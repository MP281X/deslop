import {Array, Effect, Option, Predicate, Schema, Stream, SubscriptionRef, pipe} from 'effect'

import {Router} from 'effect/ui'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

export type AppHistory = {readonly entries: readonly string[]; readonly index: number; readonly seq: number}
export type AppLocation = {readonly action: Router.Action; readonly seq: number; readonly url: string}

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
	yield* router.changes.pipe(
		Stream.runForEach(location => SubscriptionRef.update(history, state => move(state, location))),
		Effect.forkScoped({startImmediately: true})
	)
	return Stream.filter(SubscriptionRef.changes(history), state => state.seq >= router.location().seq)
})

export type RouteIntent = typeof RouteIntent.Type
export const RouteIntent = Schema.Literals(['back', 'change', 'select'])

// Leaving a selection that no longer exists replaces the workspace, so the page crossfades back to the list.
export function missingSelectionMotion() {
	if (
		typeof document === 'undefined' ||
		!Predicate.hasProperty(document, 'activeViewTransition') ||
		!CSS.supports('selector(:active-view-transition-type(design-selection-return))')
	) {
		return undefined
	}
	if (Predicate.isNotNullish(document.activeViewTransition)) {
		document.activeViewTransition.skipTransition()
		return undefined
	}
	if (matchMedia(REDUCED_MOTION).matches) return undefined
	return 'design-selection-return' as const
}

// Only an acknowledged Router move records an entry. Resizing is not a navigation intent.
export function routeDecision<Route>(
	intent: RouteIntent,
	from: Route,
	to: Route,
	previous: Option.Option<Route>,
	options: {
		depth: (route: Route) => Option.Option<number>
		equal: (left: Route, right: Route) => boolean
		parent?: (previous: Route, target: Route) => boolean
	}
) {
	const target = options.depth(to)
	if (Option.isNone(target) || options.equal(from, to)) return undefined
	if (intent === 'back') {
		if (Option.exists(previous, route => (options.parent ?? options.equal)(route, to))) return 'back'
		return 'replace'
	}
	const deeper = Option.zipWith(target, options.depth(from), (next, current) => next > current)
	if (Option.isNone(deeper)) return undefined
	if (intent === 'select' && Option.contains(deeper, true)) return 'push'
	return 'replace'
}

export const backOrHome = Effect.fn('Navigation.backOrHome')(function* (home: Router.Location['route']) {
	const router = yield* Router.Router
	const history = yield* trackHistory
	return () =>
		Stream.runForEachWhile(history, state => {
			if (state.index === 0) return Effect.as(router.replace(home), false)
			return Effect.as(router.back, false)
		})
})
