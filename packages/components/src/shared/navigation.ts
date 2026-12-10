import {
	Array,
	Effect,
	Equal,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	SubscriptionRef,
	pipe
} from 'effect'

import {Mount, Router} from 'effect/ui'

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

type SelectionMotion = typeof SelectionMotion.Type
export const SelectionMotion = Schema.Literals([
	'design-selection-open',
	'design-selection-back',
	'design-selection-return',
	'design-selection-change'
])

// The Router acknowledges the move before the browser host takes its old snapshot.
const selectionHosts = new WeakMap<Document, (target: Option.Option<string>) => Option.Option<SelectionMotion>>()

function supportsSelectionMotion(host: Document) {
	return (
		Predicate.hasProperty(host, 'activeViewTransition') &&
		CSS.supports('selector(:active-view-transition-type(design-selection-open))')
	)
}

export function selectionMotion(target: Option.Option<string>) {
	if (typeof document === 'undefined') return Option.none<SelectionMotion>()
	return Option.flatMap(Option.fromUndefinedOr(selectionHosts.get(document)), prepare => prepare(target))
}

// A missing selection replaces the workspace, so Back has no mounted row to prepare.
export function missingSelectionMotion() {
	if (typeof document === 'undefined' || selectionHosts.has(document) || !supportsSelectionMotion(document)) {
		return undefined
	}
	if (Predicate.isNotNullish(document.activeViewTransition)) {
		document.activeViewTransition.skipTransition()
		return undefined
	}
	if (matchMedia(REDUCED_MOTION).matches) return undefined
	return 'design-selection-return' as const
}

function visibleAnchor(scroll: Option.Option<Element>, anchor: Option.Option<Element>) {
	return Option.exists(Option.all({anchor, scroll}), found => {
		const box = found.anchor.getBoundingClientRect()
		const clip = found.scroll.getBoundingClientRect()
		return (
			box.width > 0 &&
			box.height > 0 &&
			box.top >= Number.max(0, clip.top) &&
			box.bottom <= Number.min(innerHeight, clip.bottom) &&
			box.left >= Number.max(0, clip.left) &&
			box.right <= Number.min(innerWidth, clip.right)
		)
	})
}

function markVisibleRow(pane: HTMLElement, id: string) {
	const scroll = pane.querySelector('.design-pane-scroll')
	const row = scroll?.querySelector(`[data-motion-key="${CSS.escape(id)}"]`)
	if (visibleAnchor(Option.fromNullishOr(scroll), Option.fromNullishOr(row?.firstElementChild))) {
		row?.setAttribute('data-motion-anchor', '')
	}
}

// Back measures the row inside the browser's update, once the hidden list is visible again.
export const WatchSelectionMotion = Mount.makeStream(
	'WatchDesignSelectionMotion',
	{args: {id: Schema.OptionFromUndefinedOr(Schema.String)}, beforeCommit: true},
	(pane: HTMLElement, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const host = pane.ownerDocument
					if (!supportsSelectionMotion(host)) return Stream.empty
					const reduced = matchMedia(REDUCED_MOTION)
					const committed = MutableRef.make(initial.id)
					const pending = MutableRef.make(false)
					function clearRow() {
						pane.querySelector('[data-motion-anchor]')?.removeAttribute('data-motion-anchor')
					}
					function prepare(target: Option.Option<string>) {
						const id = MutableRef.get(committed)
						if (MutableRef.get(pending) || Predicate.isNotNullish(host.activeViewTransition)) {
							MutableRef.set(pending, false)
							pane.removeAttribute('data-motion-return')
							clearRow()
							host.activeViewTransition?.skipTransition()
							return Option.none()
						}
						if (reduced.matches || Equal.equals(target, id)) return Option.none()
						pane.removeAttribute('data-motion-opening')
						clearRow()
						MutableRef.set(pending, true)
						return Option.match(target, {
							onNone: () =>
								Option.map(id, current => {
									const detail = pane.parentElement?.querySelector('.design-detail .design-pane-scroll')
									const title = detail?.querySelector('.design-pane-title > [aria-hidden]:first-child')
									if (visibleAnchor(Option.fromNullishOr(detail), Option.fromNullishOr(title))) {
										pane.setAttribute('data-motion-return', current)
									}
									return 'design-selection-back' as const
								}),
							onSome: opened => {
								pane.setAttribute('data-motion-opening', '')
								markVisibleRow(pane, opened)
								return Option.some<SelectionMotion>(
									Option.isNone(id) ? 'design-selection-open' : 'design-selection-change'
								)
							}
						})
					}
					yield* Effect.acquireRelease(
						Effect.sync(() => selectionHosts.set(host, prepare)),
						Function.constant(
							Effect.sync(() => {
								if (selectionHosts.get(host) === prepare) selectionHosts.delete(host)
							})
						)
					)
					// A resize or a change of the motion preference skips the running transition, until the pane unmounts.
					const signal = yield* Effect.abortSignal
					addEventListener('resize', () => host.activeViewTransition?.skipTransition(), {signal})
					reduced.addEventListener('change', () => host.activeViewTransition?.skipTransition(), {signal})
					return Stream.drain(
						Stream.map(changes, next => {
							MutableRef.set(committed, next.id)
							MutableRef.set(pending, false)
							pane.removeAttribute('data-motion-opening')
							clearRow()
							const returning = pane.getAttribute('data-motion-return')
							pane.removeAttribute('data-motion-return')
							if (Option.isNone(next.id) && returning !== null) markVisibleRow(pane, returning)
						})
					)
				})
			)
		)
)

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
