import {Command, Component, Route, Router, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Schema} from 'effect'

export type PortfolioRoute = typeof PortfolioRoute.Type
export const PortfolioRoute = Route.union({Cv: Route.make('/cv'), Home: Route.make('/')})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	OpenedLink: {url: Schema.String},
	Routed: {route: PortfolioRoute},
	ShowCv: {},
	ShowProfile: {}
})
export class OpenLink extends Command.Service<OpenLink>()('Portfolio/OpenLink', {args: {url: Schema.String}}) {}

export function PortfolioApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<Message, unknown, V>, route: PortfolioRoute) => View.Content<Message, R>
) {
	return Component.withElements(elements)({
		message: Message,
		model: PortfolioRoute,
		name: 'Portfolio',
		props: Schema.Struct({route: PortfolioRoute})
	}).make({
		init: $ => $.props.route,
		subscriptions: $ => [Router.subscription(PortfolioRoute, $.model, route => Message.Routed({route}))],
		update: {
			OpenedLink: ($, message) => $.run(Command.asNoop(OpenLink.make({url: message.url}))),
			Routed: (_, message) => message.route,
			ShowCv: $ => $.run(Command.asNoop(Router.replace(PortfolioRoute, PortfolioRoute.Cv()))),
			ShowProfile: $ => $.run(Command.asNoop(Router.replace(PortfolioRoute, PortfolioRoute.Home())))
		},
		view
	})
}
