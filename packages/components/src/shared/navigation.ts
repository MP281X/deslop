import {Array, Effect, Number, Option, Predicate, Schema, Stream, SubscriptionRef, pipe} from 'effect'

import {Router} from 'effect/ui'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

// `base` is the Router's history index of `entries[0]`.
export type AppHistory = {
	readonly base: number
	readonly entries: readonly string[]
	readonly index: number
	readonly seq: number
}
export type AppLocation = {
	readonly action: Router.Action
	readonly index: number
	readonly seq: number
	readonly url: string
}

// The Router keeps `seq` on fragment-only moves, so every event is placed by its own history index.
export function move(history: AppHistory, location: AppLocation): AppHistory {
	if (location.seq < history.seq) return history
	const index = location.index - history.base
	// A fragment move after a replace keeps its action and seq but advances to the next unrecorded entry.
	const action = location.seq === history.seq && index === history.entries.length ? 'push' : location.action
	// An event outside the entries seen so far, such as a pop before this session's first one, starts over from there.
	if (!Number.between(index, {maximum: history.entries.length - (action === 'push' ? 0 : 1), minimum: 0})) {
		return {base: location.index, entries: [location.url], index: 0, seq: location.seq}
	}
	if (action === 'push') {
		return {
			base: history.base,
			entries: pipe(history.entries, Array.take(index), Array.append(location.url)),
			index,
			seq: location.seq
		}
	}
	if (action === 'replace') {
		return {
			base: history.base,
			entries: Array.map(history.entries, (entry, at) => {
				if (at === index) return location.url
				return entry
			}),
			index,
			seq: location.seq
		}
	}
	return {base: history.base, entries: history.entries, index, seq: location.seq}
}

export const trackHistory = Effect.gen(function* () {
	const router = yield* Router.Router
	const initial = router.location()
	const history = yield* SubscriptionRef.make<AppHistory>({
		base: initial.index,
		entries: [initial.url],
		index: 0,
		seq: initial.seq
	})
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
