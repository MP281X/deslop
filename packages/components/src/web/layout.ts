import type {Cause} from 'effect'
import {Array, Effect, Equal, MutableRef, Number, Option, Queue, Schema, Stream, String, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {paneChildren} from '#src/shared/model.ts'
import type {ListOptions, PaneContent, PaneLeaf} from '#src/shared/model.ts'
import {WorkspaceFrame, resized} from '#src/shared/panes.ts'
import type {ListParts} from '#src/shared/panes.ts'

export function watch<A>(install: (out: Queue.Queue<A, Cause.Done>) => () => void) {
	return Stream.callback<A>(out =>
		Effect.acquireRelease(
			Effect.sync(() => install(out)),
			Effect.sync
		)
	)
}
export const WatchLayout = Mount.makeStream('WatchDesignLayout', {args: {}}, (node: unknown) =>
	watch<ReturnType<typeof resized>>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The design layout mount needs an HTML element')
		const observer = new ResizeObserver(() => {
			const bounds = node.getBoundingClientRect()
			Queue.offerUnsafe(out, resized({height: bounds.height, web: Option.none(), width: bounds.width}))
		})
		observer.observe(node)
		return () => observer.disconnect()
	})
)

// Read the actual seam, including a zero-width fold. A flat viewport reserves nothing.
export const WatchWorkspace = Mount.makeStream('WatchDesignWorkspace', {args: {}}, (node: unknown) =>
	Stream.unwrap(
		Effect.map(Effect.serviceOption(WorkspaceFrame), workspace =>
			watch<ReturnType<typeof resized>>(out => {
				if (!(node instanceof HTMLElement)) throw new TypeError('The workspace mount needs an HTML element')
				const enabled = Option.isSome(workspace) || node.classList.contains('design-regions')
				const columns = matchMedia('(horizontal-viewport-segments: 2)')
				const rows = matchMedia('(vertical-viewport-segments: 2)')
				function measure() {
					if (!(node instanceof HTMLElement)) return
					const bounds = node.getBoundingClientRect()
					const size = {height: bounds.height, width: bounds.width}
					if (!enabled) {
						Queue.offerUnsafe(out, resized({...size, web: Option.none()}))
						return
					}

					const rowsAxis = rows.matches ? ('rows' as const) : undefined
					const axis = columns.matches ? ('columns' as const) : rowsAxis
					if (axis === undefined) {
						Queue.offerUnsafe(out, resized({...size, web: Option.some({seam: Option.none()})}))
						return
					}
					const style = getComputedStyle(node)
					function pixels(name: string) {
						return pipe(style.getPropertyValue(name), String.trim, String.replace(/px$/u, ''), Number.parse)
					}
					const end = Option.getOrUndefined(pixels('--design-segment-end'))
					const start = Option.getOrUndefined(pixels('--design-segment-start'))
					const edge = columns.matches ? bounds.left : bounds.top
					const seam =
						start !== undefined && end !== undefined
							? Option.some({axis, gap: Number.max(0, start - end), lead: Number.max(0, end - edge)})
							: Option.none()
					Queue.offerUnsafe(out, resized({...size, web: Option.some({seam})}))
				}
				const observer = new ResizeObserver(measure)
				observer.observe(node)
				if (enabled) {
					const probe = node.querySelector('.design-seam-measure')
					if (probe !== null) observer.observe(probe)
					columns.addEventListener('change', measure)
					rows.addEventListener('change', measure)
					addEventListener('resize', measure)
				}
				return () => {
					observer.disconnect()
					columns.removeEventListener('change', measure)
					rows.removeEventListener('change', measure)
					removeEventListener('resize', measure)
				}
			})
		)
	)
)

export function secondaryRegion<M, R>(h: Html.H<M>, content: PaneContent<PaneLeaf<View.Input<M, R>>>) {
	return h.section
		.class('design-dock-pane design-region')
		.children(
			h.div
				.class('design-pane-scroll')
				.children(h.div.class('design-detail-body').children(paneChildren(Option.some(content))))
		)
}

export function primaryRows<C>(parts: ListParts, options: ListOptions<C>) {
	const rows = Option.map(Option.fromUndefinedOr(options.list.rows), draw =>
		draw(parts.activeId, parts.wide && (options.region === undefined || Option.isNone(parts.seam)), parts.listRoomy)
	)
	if (options.region === undefined || Option.isSome(parts.seam)) return rows
	return Option.some([
		...paneChildren(Option.orElse(rows, () => Option.fromUndefinedOr(options.list.empty))),
		...paneChildren(Option.some(options.region))
	])
}

function scrollFrame(box: HTMLElement) {
	return {height: box.clientHeight, limit: box.scrollHeight - box.clientHeight, width: box.clientWidth}
}

// A taller frame can temporarily clamp the scroll. Keep the requested offset until the user moves it.
export const KeepPaneScroll = Mount.makeStream(
	'KeepDesignPaneScroll',
	{args: {item: Schema.OptionFromOptional(Schema.String)}},
	(box: HTMLElement) =>
		watch<never>(() => {
			const offset = MutableRef.make(box.scrollTop)
			const frame = MutableRef.make(scrollFrame(box))
			function restore() {
				MutableRef.set(frame, scrollFrame(box))
				if (box.clientHeight > 0 && box.scrollTop !== MutableRef.get(offset)) {
					box.scrollTo({top: MutableRef.get(offset)})
				}
			}
			function remember(event: Event) {
				if (event.target !== box || box.clientHeight === 0) return
				const next = scrollFrame(box)
				const previous = MutableRef.get(frame)
				if (next.height !== previous.height || next.limit !== previous.limit || next.width !== previous.width) {
					restore()
					return
				}
				if (
					MutableRef.get(offset) > next.limit &&
					Number.between(box.scrollTop - next.limit, {maximum: 1, minimum: -1})
				) {
					return
				}
				MutableRef.set(offset, box.scrollTop)
			}
			// An implicitly focusable scroller can lose focus when its content fits, so it keeps focus until it blurs.
			function holdFocus(event: Event) {
				if (event.type === 'blur') {
					box.removeAttribute('tabindex')
					return
				}
				if (box.parentElement?.classList.contains('design-explicit-detail') === true) {
					box.setAttribute('tabindex', '-1')
				}
			}
			const observer = new ResizeObserver(restore)
			observer.observe(box)
			Array.forEach(box.children, child => observer.observe(child))
			box.addEventListener('focus', holdFocus)
			box.addEventListener('blur', holdFocus)
			box.addEventListener('scroll', remember)
			return () => {
				observer.disconnect()
				box.removeEventListener('focus', holdFocus)
				box.removeEventListener('blur', holdFocus)
				box.removeEventListener('scroll', remember)
				box.removeAttribute('tabindex')
			}
		})
)

// A hidden row cannot hold DOM focus. Use Back until the row is visible again.
const KeepPaneFocus = Mount.makeStream(
	'KeepDesignPaneFocus',
	{args: {item: Schema.OptionFromUndefinedOr(Schema.String), wide: Schema.Boolean}},
	(node: HTMLElement, initial, changes) => {
		const previous = MutableRef.make(initial)
		const origin = MutableRef.make(Option.none<HTMLElement>())
		const opener = MutableRef.make(Option.none<HTMLElement>())
		return Stream.merge(
			// The row last pressed opened the detail, even where a press leaves focus on the page.
			Stream.drain(
				Stream.tap(Stream.fromEventListener<Event>(node, 'click', {capture: true}), event =>
					Effect.sync(() => {
						if (!(event.target instanceof Element)) return
						const row = event.target.closest<HTMLElement>('.design-list-pane .design-row')
						if (row !== null) MutableRef.set(opener, Option.some(row))
					})
				)
			),
			Stream.drain(
				changes.pipe(
					Stream.map(next => ({next, prior: MutableRef.getAndSet(previous, next)})),
					Stream.tap(change =>
						Effect.sync(() => {
							if (Option.isNone(change.prior.item) || Option.isSome(change.next.item)) return
							// Going back removes the button that held focus: the row that opened the detail takes it.
							const row = Option.getOrUndefined(MutableRef.getAndSet(opener, Option.none()))
							if (row?.isConnected === true && node.ownerDocument.activeElement === node.ownerDocument.body) {
								row.focus({preventScroll: true})
							}
						})
					),
					Stream.tap(change =>
						Effect.sync(() => {
							const moved = !Equal.equals(change.prior.item, change.next.item)
							if (moved) MutableRef.set(origin, Option.none())
							if (moved || Option.isNone(change.next.item) || change.prior.wide === change.next.wide) {
								return
							}
							const back = node.querySelector<HTMLElement>('.design-detail .design-back')
							if (change.next.wide) {
								const row = Option.getOrUndefined(MutableRef.getAndSet(origin, Option.none()))
								if (
									node.ownerDocument.activeElement === back &&
									row?.matches('[aria-current="true"], [data-design-rail] *') === true
								) {
									row.focus()
								}
							} else if (
								node.ownerDocument.activeElement instanceof HTMLElement &&
								node.ownerDocument.activeElement.closest('.design-list-pane')?.parentElement === node &&
								(Option.getOrUndefined(change.next.item) === node.ownerDocument.activeElement.dataset['motionKey'] ||
									node.ownerDocument.activeElement.closest('[data-design-rail]') !== null) &&
								back !== null
							) {
								MutableRef.set(origin, Option.some(node.ownerDocument.activeElement))
								back.focus({preventScroll: true})
							}
						})
					)
				)
			)
		)
	}
)

export function paneGrid<M>(
	h: Html.H<M>,
	parts: ListParts,
	options: {fullWidth: boolean; hasRegion: boolean; item: Option.Option<string>}
) {
	return h.div
		.class(
			'design-panes',
			parts.bounded && !options.hasRegion && 'design-bounded',
			(parts.showSidebar || (options.hasRegion && Option.isSome(parts.seam))) && 'design-split'
		)
		.onMount(KeepPaneFocus({item: options.item, wide: parts.wide}))
		.attr('data-seam', Option.getOrUndefined(Option.map(parts.seam, seam => seam.axis)))
		.style(
			Option.match(parts.seam, {
				onNone: () => ({maxInlineSize: options.fullWidth && 'none'}),
				onSome: seam => ({'--design-tracks': `${seam.lead}px ${seam.gap}px minmax(0, 1fr)`})
			})
		)
}

export function paneScroll<M>(h: Html.H<M>, options: {item: Option.Option<string>; retain: boolean}) {
	const scroll = h.div.key('scroll').class('design-pane-scroll')
	if (options.retain) return scroll.onMount(KeepPaneScroll({item: options.item}))
	return scroll
}
