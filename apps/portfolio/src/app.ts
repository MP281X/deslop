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

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Back: {},
	Chosen: {id: EntryId},
	DismissedProblem: {},
	OpenFailed: Link.fields,
	OpenedLink: Link.fields,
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

// The system opens the link; one it refuses comes back as the failure the alert shows.
function opened(link: typeof Link.Encoded) {
	return Command.match(OpenLink.make({url: link.url}), {
		onFailure: () => Message.OpenFailed({name: link.name, url: link.url}),
		onSuccess: Function.constant(Component.noop)
	})
}

const Screen = Component.define({
	message: Message,
	// `failed` is the link the system refused, shown until it is dismissed or opens; `failures` counts them, one haptic each.
	model: Schema.Struct({failed: Schema.Option(Link), failures: Schema.Finite, picked: Schema.Option(EntryId)}),
	name: 'Portfolio',
	props: Schema.Struct({printUrl: Schema.String})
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
		// A link that did not open, as the alert's title and cause.
		openProblem: Option.map(model.failed, link => ({
			cause: `This iPhone could not open ${link.url}.`,
			title: `Couldn’t Open ${link.name}`
		})),
		picked: model.picked,
		retryOpen: p.part((el, event: string) => el.on(event, Message.RetriedOpen())),
		toolbar: {
			actions: [PRINT],
			choose: p.part(
				chooseToolbar(Schema.Literal('print'), () => Message.OpenedLink({name: 'the CV', url: p.props.printUrl}))
			)
		} satisfies ToolbarOptions
	}),
	update: {
		Back: $ => $.evolve({picked: Option.none()}),
		Chosen: ($, message) => $.evolve({picked: Option.some(message.id)}),
		DismissedProblem: $ => $.evolve({failed: Option.none()}),
		OpenFailed: ($, message) =>
			$.evolve({
				failed: Option.some(Link.make({name: message.name, url: message.url})),
				failures: Number.increment($.model.failures)
			}),
		OpenedLink: ($, message) => $.evolve({failed: Option.none()}).run(opened(message)),
		RetriedOpen: $ =>
			Option.match($.model.failed, {
				onNone: () => $.model,
				onSome: link => $.evolve({failed: Option.none()}).run(opened(link))
			})
	}
})

export type PortfolioScreen = Component.Headless.Parts<typeof Screen>

export function PortfolioApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: PortfolioScreen) => View.Content<never, R>
) {
	return Component.withElements(elements)({
		message: Schema.Never,
		model: Schema.Null,
		name: 'App',
		props: Schema.Struct({printUrl: Schema.String})
	}).make({
		init: Function.constNull,
		update: Function.constNull,
		view: h => Screen(h, {props: {printUrl: h.props.printUrl}, view: screen => view(h, screen)})
	})
}
