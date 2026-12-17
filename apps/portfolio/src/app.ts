import {Number, Function, Option, Schema} from 'effect'

import {Command, Component, Route, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {Control, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'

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

// The part of the iPhone's page at its top: the person, then each heading the jump bar reaches.
export type Part = typeof Part.Type
export const Part = Schema.Literals(['top', 'experience', 'projects', 'skills', 'education', 'contact'])

// The line of the page at its top as Swift names it: its part, and how many lines into that part it sits, such as `experience:3`.
export type PlaceId = typeof PlaceId.Type
export const PlaceId = Schema.TemplateLiteralParser([Part, ':', Schema.Int])

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	DismissedProblem: {},
	Failed: {failure: Failure},
	Jumped: {part: Part},
	Moved: {line: Schema.Int, part: Part},
	OpenedLink: Link.fields,
	Printed: {},
	RetriedOpen: {}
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

const Screen = Component.define({
	message: Message,
	// `failed` is the link the system refused, shown until it is dismissed or opens; `failures` counts them, one haptic each.
	// `place` is the line at the top of the iPhone's page, kept through a fold.
	model: Schema.Struct({
		failed: Schema.Option(Failure),
		failures: Schema.Finite,
		place: Schema.Struct({line: Schema.Int, part: Part})
	}),
	name: 'Portfolio'
}).make({
	init: () => ({failed: Option.none(), failures: 0, place: {line: 0, part: 'top' as const}}),
	parts: (p, model) => ({
		dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
		failures: model.failures,
		// The jump bar's button for a part.
		jump: p.part((el, part: Part) => el.on('buttonPress', Message.Jumped({part}))),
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
		retryOpen: p.part((el, event: string) => el.on(event, Message.RetriedOpen())),
		toolbar: {
			actions: [PRINT],
			choose: p.part(chooseToolbar(Schema.Literal('print'), () => Message.Printed()))
		} satisfies ToolbarOptions
	}),
	update: {
		DismissedProblem: $ => $.evolve({failed: Option.none()}),
		Failed: ($, message) =>
			$.evolve({failed: Option.some(message.failure), failures: Number.increment($.model.failures)}),
		Jumped: ($, message) => $.evolve({place: {line: 0, part: message.part}}),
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
			})
	}
})

export type PortfolioScreen = Component.Headless.Parts<typeof Screen>

export function PortfolioApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: PortfolioScreen) => View.Content<never, R>
) {
	return Component.withElements(elements)({message: Schema.Never, model: Schema.Null, name: 'App'}).make({
		init: Function.constNull,
		update: Function.constNull,
		view: h => Screen(h, {view: screen => view(h, screen)})
	})
}
