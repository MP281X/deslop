import {Array, Effect, Function, Layer, Option, Predicate, Record, Schema, Stream, pipe} from 'effect'
import type {Types} from 'effect'

import {Command, Router} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import {RouteIntent, routeDecision, trackHistory} from '@deslop/components/navigation'
import {WorkspaceFrame} from '@deslop/components/panes'

export type RouteValue = {readonly _tag: string}

// The decoded search a patch names part of: every key of the routes' searches, typed as each route decodes it.
export type SearchOf<Route> = Types.UnionToIntersection<Route extends {readonly search: infer Search} ? Search : never>

class NavigateWorkspace extends Command.Service<NavigateWorkspace>()('NavigateWorkspace', {
	args: {from: Schema.String, intent: RouteIntent, to: Schema.String}
}) {}

export function workspaceNavigation<Route extends RouteValue & {readonly search: Readonly<Record<string, unknown>>}>(
	routes: {
		readonly parse: (url: string) => Option.Option<Route>
		readonly print: (route: Route) => string
		readonly printPath: (route: Route) => string
	},
	depth: (route: Route) => Option.Option<number>,
	parent: (previous: Route, target: Route) => boolean
) {
	return {
		issue: (intent: RouteIntent, from: Route, to: Route) =>
			Command.asNoop(NavigateWorkspace.make({from: routes.print(from), intent, to: routes.print(to)})),
		// An app provides this around its root, which marks its page as a list-detail workspace too.
		layer: Layer.merge(
			NavigateWorkspace.toLayer(
				Effect.gen(function* () {
					const router = yield* Router.Router
					const history = yield* trackHistory
					return request =>
						Stream.runForEachWhile(history, state =>
							Option.match(Option.all({from: routes.parse(router.location().url), to: routes.parse(request.to)}), {
								onNone: () => Effect.succeed(false),
								onSome: route => {
									if (routes.print(route.from) !== request.from) return Effect.succeed(false)
									const decision = routeDecision(
										request.intent,
										route.from,
										route.to,
										pipe(state.entries, Array.get(state.index - 1), Option.flatMap(routes.parse)),
										{depth, equal: (left, right) => routes.print(left) === routes.print(right), parent}
									)
									if (decision === undefined) return Effect.succeed(false)
									if (decision === 'back') return Effect.as(router.back, false)
									if (routes.printPath(route.from) !== routes.printPath(route.to)) {
										return Effect.as(router.replace(route.to), false)
									}
									return Effect.as(
										router.patchSearch(
											route.from,
											{...Record.map(route.from.search, Function.constUndefined), ...route.to.search},
											{history: decision, scroll: false}
										),
										false
									)
								}
							})
						)
				})
			),
			Layer.succeed(WorkspaceFrame, true)
		)
	}
}

// Back from an item: to the home route from any other, to the page before when the list is behind the item, else to the list.
export function goBack<Route extends RouteValue>(
	model: {readonly hasListBehind: boolean; readonly route: Route},
	home: RouteValue,
	list: Partial<SearchOf<Route>>
) {
	if (!Predicate.isTagged(model.route, home._tag)) return Command.asNoop(Router.Replace.make({route: home}))
	if (model.hasListBehind) return Command.asNoop(Router.Back.make({}))
	return Command.asNoop(Router.PatchSearch.make({history: 'replace', patch: list, route: model.route, scroll: false}))
}

// Opening an item from the list pushes a page; from another item it replaces the page.
export function openItem<Route extends RouteValue>(
	route: Route,
	isOpen: (route: Route) => boolean,
	patch: Partial<SearchOf<Route>>
) {
	return Command.asNoop(
		Router.PatchSearch.make({
			history: isOpen(route) ? ('replace' as const) : ('push' as const),
			patch,
			route,
			scroll: false
		})
	)
}

// The detail slides in as an item opens and out as it closes.
export function slide<Route extends RouteValue, Step extends {viewTransition: (types: readonly string[]) => Step}>(
	step: Step,
	isOpen: (route: Route) => boolean,
	from: Route,
	to: Route
) {
	if (isOpen(to) && !isOpen(from)) return step.viewTransition(['design-detail-in'])
	if (!isOpen(to) && isOpen(from)) return step.viewTransition(['design-detail-out'])
	return step
}

// Whether the list stays one step behind the item: it does once the item opened from it.
export function listBehind<Route extends RouteValue>(
	model: {readonly hasListBehind: boolean; readonly route: Route},
	isOpen: (route: Route) => boolean
) {
	return model.hasListBehind || !isOpen(model.route)
}

// The parts that select an item in a list and go back from it.
export function selection<Msg, Props, V extends View.Elements>(
	p: Component.PartsHelper<Msg, Props, V>,
	input: {
		readonly back: Msg
		readonly id: Option.Option<string>
		readonly open: boolean
		readonly select: (id: string) => Msg
	}
) {
	return {
		back: p.part((el, event: string) => el.on(event, input.back)),
		id: Option.filter(input.id, () => input.open),
		select: p.part((el, event: string, id: string) => el.on(event, input.select(id)))
	}
}
