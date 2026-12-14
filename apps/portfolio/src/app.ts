import {Number, Function, Option, Schema} from 'effect'

import {Command, Component, Route, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {Control, chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'

import {ProfileScreen} from '#profile/shared.ts'

const PRINT = Control.cases.Command.make({id: 'print', label: 'Print', nativeSymbol: Option.some('printer')})

export type PortfolioRoute = typeof PortfolioRoute.Type
export const PortfolioRoute = Route.union({Cv: Route.make(ProfileScreen.cvPath), Home: Route.make('/')})

// A row of the iPhone's list: the profile, or one job, project, study or skill area.
export type EntryId = typeof EntryId.Type
export const EntryId = Schema.String.pipe(Schema.brand('EntryId'))

// A link the iPhone hands to the system: what it is called, such as `Email`, and its address.
class Link extends Schema.Class<Link, {readonly brand: unique symbol}>('portfolio/Link')({
	name: Schema.String,
	url: Schema.String
}) {}

// What the system refused: a link it could not open, or the CV it could not print.
export type Failure = typeof Failure.Type
export const Failure = Schema.TaggedUnion({Link: Link.fields, Print: {}})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Back: {},
	Chosen: {id: EntryId},
	DismissedProblem: {},
	Failed: {failure: Failure},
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
	model: Schema.Struct({failed: Schema.Option(Failure), failures: Schema.Finite, picked: Schema.Option(EntryId)}),
	name: 'Portfolio'
}).make({
	init: () => ({failed: Option.none(), failures: 0, picked: Option.none()}),
	parts: (p, model) => ({
		back: p.part((el, event: string) => el.on(event, Message.Back())),
		// The row a native list's selection opens, or none after Back.
		chosen: p.part(
			chooseRow<Message>({back: Message.Back(), open: id => Option.some(Message.Chosen({id: EntryId.make(id)}))})
		),
		dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
		failures: model.failures,
		open: p.part((el, event: string, name: string, url: string) => el.on(event, Message.OpenedLink({name, url}))),
		// A link that did not open, or a CV that did not print, as the alert's title and cause.
		openProblem: Option.map(
			model.failed,
			Failure.match({
				Link: link => ({cause: `This iPhone could not open ${link.url}.`, title: `Couldn’t Open ${link.name}`}),
				Print: () => ({cause: 'This iPhone could not print the CV.', title: 'Couldn’t Print CV'})
			})
		),
		picked: model.picked,
		retryOpen: p.part((el, event: string) => el.on(event, Message.RetriedOpen())),
		toolbar: {
			actions: [PRINT],
			choose: p.part(chooseToolbar(Schema.Literal('print'), () => Message.Printed()))
		} satisfies ToolbarOptions
	}),
	update: {
		Back: $ => $.evolve({picked: Option.none()}),
		Chosen: ($, message) => $.evolve({picked: Option.some(message.id)}),
		DismissedProblem: $ => $.evolve({failed: Option.none()}),
		Failed: ($, message) =>
			$.evolve({failed: Option.some(message.failure), failures: Number.increment($.model.failures)}),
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
