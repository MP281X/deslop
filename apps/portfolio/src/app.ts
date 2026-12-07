import {Option, Schema} from 'effect'

import {Command, Component, Route, Router, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

export type PortfolioRoute = typeof PortfolioRoute.Type
export const PortfolioRoute = Route.union({Cv: Route.make('/cv'), Home: Route.make('/')})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	DismissedLink: {},
	LinkFailed: {url: Schema.String},
	OpenedLink: {url: Schema.String},
	Routed: {route: PortfolioRoute},
	ShowCv: {},
	ShowProfile: {}
})

export class OpenLinkError extends Schema.TaggedError<OpenLinkError>()('OpenLinkError', {
	cause: Schema.Unknown,
	url: Schema.String
}) {}
export class OpenLink extends Command.Service<OpenLink>()('Portfolio/OpenLink', {
	args: {url: Schema.String},
	error: OpenLinkError
}) {}

export type PortfolioModel = typeof PortfolioModel.Type
const PortfolioModel = Schema.Struct({route: PortfolioRoute, unopened: Schema.OptionFromUndefinedOr(Schema.String)})

export function PortfolioApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<Message, unknown, V>, model: PortfolioModel) => View.Content<Message, R>
) {
	return Component.withElements(elements)({
		message: Message,
		model: PortfolioModel,
		name: 'Portfolio',
		props: Schema.Struct({route: PortfolioRoute})
	}).make({
		init: $ => ({route: $.props.route, unopened: Option.none()}),
		subscriptions: $ => [Router.subscription(PortfolioRoute, $.model.route, route => Message.Routed({route}))],
		update: {
			DismissedLink: $ => $.evolve({unopened: Option.none()}),
			LinkFailed: ($, message) => $.evolve({unopened: Option.some(message.url)}),
			OpenedLink: ($, message) =>
				$.run(
					Command.match(OpenLink.make({url: message.url}), {
						onFailure: error => Message.LinkFailed({url: error.url}),
						onSuccess: () => Component.noop
					})
				),
			Routed: ($, message) => $.evolve({route: message.route}),
			ShowCv: $ => $.run(Command.asNoop(Router.replace(PortfolioRoute, PortfolioRoute.Cv()))),
			ShowProfile: $ => $.run(Command.asNoop(Router.replace(PortfolioRoute, PortfolioRoute.Home())))
		},
		view
	})
}
