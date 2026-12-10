import {Function, Option, Schema} from 'effect'

import {Command, Component, Route, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarActionOptions, ToolbarOptions} from '@deslop/components/model'

const PRINT = {id: 'print', label: 'Print', nativeSymbol: 'printer'} as const satisfies ToolbarActionOptions

export type PortfolioRoute = typeof PortfolioRoute.Type
export const PortfolioRoute = Route.union({Cv: Route.make('/cv'), Home: Route.make('/')})

// A row of the iPhone's list: the profile, or one job, project, study or skill area.
type EntryId = typeof EntryId.Type
const EntryId = Schema.String.pipe(Schema.brand('EntryId'))

type Message = typeof Message.Type
const Message = UiSchema.TaggedEnum({Back: {}, Chosen: {id: EntryId}, OpenedLink: {url: Schema.String}})

export class OpenLinkError extends Schema.TaggedError<OpenLinkError>()('OpenLinkError', {
	cause: Schema.Unknown,
	url: Schema.String
}) {}
export class OpenLink extends Command.Service<OpenLink>()('Portfolio/OpenLink', {
	args: {url: Schema.String},
	error: OpenLinkError
}) {}

const Screen = Component.define({
	message: Message,
	model: Schema.Struct({picked: Schema.Option(EntryId)}),
	name: 'Portfolio',
	props: Schema.Struct({printUrl: Schema.String})
}).make({
	init: () => ({picked: Option.none()}),
	parts: (p, model) => ({
		back: p.part((el, event: string) => el.on(event, Message.Back())),
		// The row a native list's selection opens, or none after Back.
		chosen: p.part(
			chooseRow<Message>({back: Message.Back(), open: id => Option.some(Message.Chosen({id: EntryId.make(id)}))})
		),
		open: p.part((el, event: string, url: string) => el.on(event, Message.OpenedLink({url}))),
		picked: model.picked,
		toolbar: {
			actions: [PRINT],
			choose: p.part(chooseToolbar(Schema.Literal(PRINT.id), () => Message.OpenedLink({url: p.props.printUrl})))
		} satisfies ToolbarOptions
	}),
	update: {
		Back: $ => $.evolve({picked: Option.none()}),
		Chosen: ($, message) => $.evolve({picked: Option.some(message.id)}),
		OpenedLink: ($, message) =>
			$.run(
				Command.match(OpenLink.make({url: message.url}), {
					onFailure: Function.constant(Component.noop),
					onSuccess: Function.constant(Component.noop)
				})
			)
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
