import {Option, Predicate} from 'effect'
import type {Types} from 'effect'

import {Command, Router} from 'effect/ui'
import type {View, Component} from 'effect/ui'

export type RouteValue = {readonly _tag: string}

// The decoded search a patch names part of: every key of the routes' searches, typed as each route decodes it.
export type SearchOf<Route> = Types.UnionToIntersection<Route extends {readonly search: infer Search} ? Search : never>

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

// The parts that select an item in a list and go back from it; a row's link sends the app's own id for the item.
export function selection<Msg, Props, V extends View.Elements, Id extends string>(
	p: Component.PartsHelper<Msg, Props, V>,
	input: {
		readonly back: Msg
		readonly id: Option.Option<string>
		readonly open: boolean
		readonly select: (id: Id) => Msg
	}
) {
	return {
		back: p.part((el, event: string) => el.on(event, input.back)),
		id: Option.filter(input.id, () => input.open),
		select: p.part((el, event: string, id: Id) => el.on(event, input.select(id)))
	}
}
