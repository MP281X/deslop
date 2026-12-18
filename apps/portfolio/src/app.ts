import {Context, DateTime, Effect, Function, Layer, Number, Option, Schema, Stream} from 'effect'

import {AsyncResult, AtomRpc} from 'effect/reactivity'
import {Command, Component, Route, Subscription, UiSchema} from 'effect/ui'

import {Control, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {Shell, observeRead} from '@deslop/runtime/client/shell'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {LookingRead, lookingOf} from '#looking/screen.ts'
import {PresenceRpcs} from '#presence/contract.ts'
import {ProfileScreen} from '#profile/shared.ts'

const PRINT = Control.cases.Command.make({id: 'print', label: 'Print', nativeSymbol: Option.some('printer')})

export type PortfolioRoute = typeof PortfolioRoute.Type
export const PortfolioRoute = Route.union({Cv: Route.make(ProfileScreen.cvPath), Home: Route.make('/')})

// A link the iPhone hands to the system: what it is called, such as `Email`, and its address.
class Link extends Schema.Class<Link, {readonly brand: unique symbol}>('portfolio/Link')({
	name: Schema.String,
	url: Schema.String
}) {}

// What the system refused: a link it could not open, or the CV it could not print.
export type Failure = typeof Failure.Type
export const Failure = Schema.TaggedUnion({Link: Link.fields, Print: {}})

// The part of the iPhone's page at its top: who is looking and the person, then each heading the jump bar reaches, the same in both poses.
export type Part = typeof Part.Type
export const Part = Schema.Literals(['top', 'experience', 'projects', 'skills', 'education'])

// The line of the page at its top as Swift names it: its part, and how many lines into that part it sits, such as `experience:3`.
export type PlaceId = typeof PlaceId.Type
export const PlaceId = Schema.TemplateLiteralParser([Part, ':', Schema.Int])

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	DismissedProblem: {},
	Failed: {failure: Failure},
	Jumped: {part: Part},
	// Who is looking now, as the owner's live read last said, and when it said it.
	Looked: {at: DateTimeUtcFromFiniteMillis, read: LookingRead},
	Moved: {line: Schema.Int, part: Part},
	OpenedLink: Link.fields,
	Printed: {},
	RetriedOpen: {},
	ToggledLooking: {}
})

export class OpenLinkError extends Schema.TaggedError<OpenLinkError, {readonly brand: unique symbol}>()(
	'OpenLinkError',
	{cause: Schema.Unknown, url: Schema.String}
) {}
export class OpenLink extends Command.Service<OpenLink>()('Portfolio/OpenLink', {
	args: {url: Schema.String},
	error: OpenLinkError
}) {}

export class PrintCvError extends Schema.TaggedError<PrintCvError, {readonly brand: unique symbol}>()('PrintCvError', {
	cause: Schema.Unknown
}) {}
// The CV ships inside the app and prints with no connection.
export class PrintCv extends Command.Service<PrintCv>()('Portfolio/PrintCv', {args: {}, error: PrintCvError}) {}

// The system opens the link or prints the CV; one it refuses comes back as the failure the alert shows.
function attempt(failure: Failure) {
	const settled = {onFailure: () => Message.Failed({failure}), onSuccess: Function.constant(Component.noop)}
	return Failure.match(failure, {
		Link: link => Command.match(OpenLink.make({url: link.url}), settled),
		Print: () => Command.match(PrintCv.make({}), settled)
	})
}

// The owner's live read of who is looking, through the shell's socket and account: Gateway lets only its admin watch.
const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Portfolio/Rpc', {
		group: PresenceRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}
	// Live only: unlike the house apps' reads, no copy is saved for the next launch, since nothing about visitors may outlive the visit.
	return {
		looking: shell.stream(Client.runtime, get =>
			keepValueThroughOutages(
				get,
				Stream.unwrap(Effect.map(Client, call => call('presence.watch', undefined))),
				reconnectOnDrop
			)
		)
	}
})

export class PortfolioReads extends Context.Service<PortfolioReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/portfolio/app/PortfolioReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

const Screen = Component.define({
	message: Message,
	// `failed` is the link the system refused, shown until it is dismissed or opens; `failures` counts them, one haptic each.
	// `place` is the line at the top of the iPhone's page, the same part in both poses, so a fold keeps it.
	// `looking` is who is looking now and `updated` when it last answered, both in memory only; `lookingOpen` whether their names show under the row.
	model: Schema.Struct({
		failed: Schema.Option(Failure),
		failures: Schema.Finite,
		looking: LookingRead,
		lookingOpen: Schema.Boolean,
		place: Schema.Struct({line: Schema.Int, part: Part}),
		updated: Schema.Option(Schema.DateTimeUtc)
	}),
	name: 'Portfolio',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: PortfolioRoute})
}).make({
	init: () => ({
		failed: Option.none(),
		failures: 0,
		looking: AsyncResult.initial(),
		lookingOpen: false,
		place: {line: 0, part: 'top' as const},
		updated: Option.none()
	}),
	parts: (p, model) => ({
		dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
		failures: model.failures,
		// The jump bar's button for a part.
		jump: p.part((el, part: Part) => el.on('buttonPress', Message.Jumped({part}))),
		// Who is looking now: the header's line, the Menu's summary, the row and its names.
		looking: {...lookingOf(model.looking, model.updated), open: model.lookingOpen},
		// The page's scroll, as Swift reports the line now at its top.
		moved: p.part((el, event: string) =>
			el.on(event, (payload: unknown) =>
				Option.getOrUndefined(
					Option.map(
						Schema.decodeUnknownOption(Schema.Struct({scrollPosition: Schema.Struct({id: PlaceId})}))(payload),
						found => Message.Moved({line: found.scrollPosition.id[2], part: found.scrollPosition.id[0]})
					)
				)
			)
		),
		open: p.part((el, event: string, name: string, url: string) => el.on(event, Message.OpenedLink({name, url}))),
		// A link that did not open, or a CV that did not print, as the alert's title and cause.
		openProblem: Option.map(
			model.failed,
			Failure.match({
				Link: link => ({cause: `This iPhone could not open ${link.url}.`, title: `Couldn’t open ${link.name}`}),
				Print: () => ({cause: 'This iPhone could not print the CV.', title: 'Couldn’t print the CV'})
			})
		),
		place: model.place,
		// No read replaces the CV: without the owner's account it still reads and prints, and only the row says why it sees nobody.
		reads: [],
		retryOpen: p.part((el, event: string) => el.on(event, Message.RetriedOpen())),
		routeMissing: false,
		toggleLooking: p.part((el, event: string) => el.on(event, Message.ToggledLooking())),
		toolbar: {
			actions: [PRINT],
			choose: p.part(chooseToolbar(Schema.Literal('print'), () => Message.Printed()))
		} satisfies ToolbarOptions
	}),
	subscriptions: () => [
		Subscription.make(
			'looking',
			observeRead(
				PortfolioReads.useSync(reads => reads.looking),
				read => Message.Looked({at: DateTime.nowUnsafe(), read})
			)
		)
	],
	update: {
		DismissedProblem: $ => $.evolve({failed: Option.none()}),
		Failed: ($, message) =>
			$.evolve({failed: Option.some(message.failure), failures: Number.increment($.model.failures)}),
		Jumped: ($, message) => $.evolve({place: {line: 0, part: message.part}}),
		// Names close when nobody is left to name.
		Looked: ($, message) =>
			$.evolve({
				looking: message.read,
				lookingOpen: $.model.lookingOpen && AsyncResult.isSuccess(message.read),
				updated: AsyncResult.isSuccess(message.read) ? Option.some(message.at) : $.model.updated
			}),
		// A fold reversed mid-gesture can rebuild the page's scroll view under the split, which then reports the page's first line. A reader scrolling up reaches it from the line just below, so only a jump there from further down is the rebuild's, and the place stays.
		Moved: ($, message) =>
			(message.part === 'top' &&
				$.model.place.part !== 'top' &&
				!($.model.place.part === 'experience' && $.model.place.line === 0)) ||
			($.model.place.part === message.part && $.model.place.line === message.line)
				? $.model
				: $.evolve({place: {line: message.line, part: message.part}}),
		OpenedLink: ($, message) =>
			$.evolve({failed: Option.none()}).run(attempt(Failure.cases.Link.make({name: message.name, url: message.url}))),
		Printed: $ => $.evolve({failed: Option.none()}).run(attempt(Failure.cases.Print.make({}))),
		RetriedOpen: $ =>
			Option.match($.model.failed, {
				onNone: () => $.model,
				onSome: failure => $.evolve({failed: Option.none()}).run(attempt(failure))
			}),
		ToggledLooking: $ => $.evolve({lookingOpen: !$.model.lookingOpen})
	}
})

export type PortfolioScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const PortfolioApp = shellApp({
	every: '15 seconds',
	name: 'Portfolio',
	props: Schema.Struct({route: PortfolioRoute}),
	screen: Screen,
	workspace: Layer.empty
})
