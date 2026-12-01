import {Router} from '@effect/ui'

import {Array, Effect, Option, Schema, Stream, SubscriptionRef, pipe} from 'effect'

import type {Absent} from '#src/shared/model.ts'

type AppHistory = {readonly entries: readonly string[]; readonly index: number; readonly seq: number}
type AppLocation = {readonly action: Router.Action; readonly seq: number; readonly url: string}

// fallow-ignore-next-line unused-export private-type-leak -- Navigation uses this fold here; the export allows tests to exercise it with plain values.
export function move(history: AppHistory, location: AppLocation) {
	if (location.seq <= history.seq) return history
	if (location.action === 'push') {
		return {
			entries: pipe(history.entries, Array.take(history.index + 1), Array.append(location.url)),
			index: history.index + 1,
			seq: location.seq
		}
	}
	if (location.action === 'replace') {
		return {
			entries: Array.map(history.entries, (entry, at) => {
				if (at === history.index) return location.url
				return entry
			}),
			index: history.index,
			seq: location.seq
		}
	}
	// The Router doesn't expose the browser's history index. Only trust a pop to a known, unambiguous entry.
	function matches(entry: string) {
		return entry === location.url
	}
	return pipe(
		history.entries,
		Array.findFirstIndex(matches),
		Option.filter(index => pipe(history.entries, Array.findLastIndex(matches), Option.contains(index))),
		Option.match({
			onNone: () => ({entries: [location.url], index: 0, seq: location.seq}),
			onSome: index => ({entries: history.entries, index, seq: location.seq})
		})
	)
}

export const trackHistory = Effect.gen(function* () {
	const router = yield* Router.Router
	const initial = router.location()
	const history = yield* SubscriptionRef.make<AppHistory>({entries: [initial.url], index: 0, seq: initial.seq})
	yield* pipe(
		router.changes,
		Stream.runForEach(location => SubscriptionRef.update(history, state => move(state, location))),
		Effect.forkScoped({startImmediately: true})
	)
	return Stream.filter(SubscriptionRef.changes(history), state => state.seq >= router.location().seq)
})

export type RouteIntent = typeof RouteIntent.Type
export const RouteIntent = Schema.Literals(['back', 'change', 'select'])

// Only an acknowledged Router move records an entry. Resizing is not a navigation intent.
export function routeDecision<Route>(
	intent: RouteIntent,
	from: Route,
	to: Route,
	previous: Option.Option<Route>,
	options: {
		depth: (route: Route) => number | Absent
		equal: (left: Route, right: Route) => boolean
		parent?: (previous: Route, target: Route) => boolean
	}
) {
	const current = options.depth(from)
	const target = options.depth(to)
	if (target === undefined || options.equal(from, to)) return undefined
	if (intent === 'back') {
		if (Option.exists(previous, route => (options.parent ?? options.equal)(route, to))) return 'back'
		return 'replace'
	}
	if (current === undefined) return undefined
	if (intent === 'select' && target > current) return 'push'
	return 'replace'
}

export function backOrHome(home: Router.Location['route']) {
	return Effect.gen(function* () {
		const router = yield* Router.Router
		const history = yield* trackHistory
		return () =>
			Stream.runForEachWhile(history, state => {
				if (state.index === 0) return Effect.as(router.replace(home), false)
				return Effect.as(router.back, false)
			})
	})
}
