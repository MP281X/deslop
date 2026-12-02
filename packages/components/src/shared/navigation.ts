import {Mount, Router} from '@effect/ui'

import {
	Array,
	Effect,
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

import type {Absent} from '#src/shared/model.ts'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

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

type SelectionMotion = typeof SelectionMotion.Type
export const SelectionMotion = Schema.Literals([
	'design-selection-open',
	'design-selection-back',
	'design-selection-return',
	'design-selection-change'
])

// The Router acknowledges the move before the browser host takes its old snapshot.
const selectionHosts = new WeakMap<Document, (target: string | Absent) => SelectionMotion | Absent>()

function supportsSelectionMotion(host: Document) {
	return (
		Predicate.hasProperty(host, 'activeViewTransition') &&
		CSS.supports('selector(:active-view-transition-type(design-selection-open))')
	)
}

export function selectionMotion(target: string | Absent) {
	if (typeof document === 'undefined') return undefined
	return selectionHosts.get(document)?.(target)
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

function visibleAnchor(scroll: Element | null | Absent, anchor: Element | null | Absent) {
	const box = anchor?.getBoundingClientRect()
	const clip = scroll?.getBoundingClientRect()
	return (
		box !== undefined &&
		clip !== undefined &&
		box.width > 0 &&
		box.height > 0 &&
		box.top >= Number.max(0, clip.top) &&
		box.bottom <= Number.min(innerHeight, clip.bottom) &&
		box.left >= Number.max(0, clip.left) &&
		box.right <= Number.min(innerWidth, clip.right)
	)
}

function markVisibleRow(pane: HTMLElement, id: string) {
	const scroll = pane.querySelector('.design-pane-scroll')
	const row = scroll?.querySelector(`[data-motion-key="${CSS.escape(id)}"]`)
	if (visibleAnchor(scroll, row?.firstElementChild)) row?.setAttribute('data-motion-anchor', '')
}

// Back measures the row inside the browser's update, once the hidden list is visible again.
export const WatchSelectionMotion = Mount.makeStream(
	'WatchDesignSelectionMotion',
	{args: {id: Schema.UndefinedOr(Schema.String)}, beforeCommit: true},
	(pane: HTMLElement, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const host = pane.ownerDocument
					if (!supportsSelectionMotion(host)) return Stream.empty
					const reduced = matchMedia(REDUCED_MOTION)
					const committed = MutableRef.make(initial.id)
					const pending = MutableRef.make(false)
					function cancel() {
						host.activeViewTransition?.skipTransition()
					}
					function clearRow() {
						pane.querySelector('[data-motion-anchor]')?.removeAttribute('data-motion-anchor')
					}
					function prepare(target: string | Absent) {
						const id = MutableRef.get(committed)
						if (MutableRef.get(pending) || Predicate.isNotNullish(host.activeViewTransition)) {
							MutableRef.set(pending, false)
							pane.removeAttribute('data-motion-return')
							clearRow()
							cancel()
							return undefined
						}
						if (reduced.matches || target === id) return undefined
						pane.removeAttribute('data-motion-opening')
						clearRow()
						MutableRef.set(pending, true)
						if (target === undefined && id !== undefined) {
							const detail = pane.parentElement?.querySelector('.design-detail .design-pane-scroll')
							if (visibleAnchor(detail, detail?.querySelector('.design-pane-title > [aria-hidden]:first-child'))) {
								pane.setAttribute('data-motion-return', id)
							}
							return 'design-selection-back' as const
						}
						if (target !== undefined) {
							pane.setAttribute('data-motion-opening', '')
							markVisibleRow(pane, target)
							if (id === undefined) return 'design-selection-open' as const
						}
						return 'design-selection-change' as const
					}
					yield* Effect.acquireRelease(
						Effect.sync(() => {
							selectionHosts.set(host, prepare)
							addEventListener('resize', cancel)
							reduced.addEventListener('change', cancel)
						}),
						Function.constant(
							Effect.sync(() => {
								if (selectionHosts.get(host) === prepare) selectionHosts.delete(host)
								removeEventListener('resize', cancel)
								reduced.removeEventListener('change', cancel)
							})
						)
					)
					return Stream.drain(
						Stream.map(changes, next => {
							MutableRef.set(committed, next.id)
							MutableRef.set(pending, false)
							pane.removeAttribute('data-motion-opening')
							clearRow()
							const returning = pane.getAttribute('data-motion-return')
							pane.removeAttribute('data-motion-return')
							if (next.id === undefined && returning !== null) markVisibleRow(pane, returning)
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
