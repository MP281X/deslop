import {Array, Effect, Option, Schema, Stream, pipe} from 'effect'
import type {Types} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router, Subscription} from 'effect/ui'

import {isSavedRead} from '#client/snapshot.ts'

// What an address says whose page or item is not there.
export const NOWHERE = 'Nothing is at this link.'

// Whether the server's first answer shows that an address leads nowhere, also where the device's copy still held the item. One that goes while it is open does not.
export function leadsNowhere<A, Id>(
	item: Option.Option<Id>,
	read: {readonly after: AsyncResult.AsyncResult<A, unknown>; readonly before: AsyncResult.AsyncResult<A, unknown>},
	holds: (found: A, id: Id) => boolean
) {
	return Option.exists(
		item,
		id =>
			AsyncResult.isSuccess(read.after) &&
			!holds(read.after.value, id) &&
			(Option.isNone(AsyncResult.value(read.before)) || isSavedRead(read.before))
	)
}

export type RouteValue = {readonly _tag: string}

// The decoded search a patch names part of: every key of the routes' searches, typed as each route decodes it.
export type SearchOf<Route> = Types.UnionToIntersection<Route extends {readonly search: infer Search} ? Search : never>

// The page shown and the app's pages behind it, oldest first; none behind one opened by a link.
export function placeFields<R extends RouteValue>(route: Schema.Codec<R, unknown>) {
	return {behind: Schema.Array(Schema.Struct({index: Schema.Int, route})), route}
}

export type Place<R> = {readonly behind: readonly {readonly index: number; readonly route: R}[]; readonly route: R}

// Follows the address and the history under it, which a reload keeps and this list does not.
export function watchPlace<R extends RouteValue, M>(
	routes: {readonly parse: (url: string) => Option.Option<R>},
	message: (place: Place<R>) => M
) {
	return Subscription.make(
		'place',
		Stream.unwrap(
			Effect.map(Router.Router, router =>
				router.changes.pipe(
					Stream.scan(Array.empty<Place<R>['behind'][number]>, (pages, location) =>
						pipe(
							pages,
							Array.filter(page => page.index < location.index),
							Array.appendAll(
								pipe(
									routes.parse(location.url),
									Option.map(route => ({index: location.index, route})),
									Option.toArray
								)
							)
						)
					),
					Stream.filter(Array.isArrayNonEmpty),
					Stream.map(pages => message({behind: Array.initNonEmpty(pages), route: Array.lastNonEmpty(pages).route}))
				)
			)
		)
	)
}

// Back to the last page behind that is the one wanted, however deep, in one step, as Safari takes two in a row for one. A page opened by a link gives way to `otherwise`. Let go of the pages behind as it runs, and asked twice, as by a double press, it still goes back once.
export function goBack<R extends RouteValue>(
	behind: Place<R>['behind'],
	is: (route: R) => boolean,
	otherwise: NoInfer<R>
) {
	return pipe(
		behind,
		Array.findLast(page => is(page.route)),
		Option.match({
			onNone: () => Command.asNoop(Router.Replace.make({route: otherwise})),
			onSome: page => Command.asNoop(Router.Retry.make({attempt: Router.Attempt.members[2].make({index: page.index})}))
		})
	)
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
