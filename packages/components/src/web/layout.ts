import {Component, Mount} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Html} from '@effect/ui/html'

import {
	Array,
	Boolean,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {WorkspaceFrame, paneChildren, paneMoved, resized} from '#src/shared/model.ts'
import type {Absent, ListOptions, ListParts, PaneContent, PaneLeaf, PaneName} from '#src/shared/model.ts'

const DIVIDER = 8
const COLUMN = {flex: '1', minHeight: '0', minWidth: '0'} as const

export const WatchLayout = Mount.makeStream('WatchDesignLayout', {args: {}}, (node: unknown) =>
	Stream.callback<ReturnType<typeof resized>>(out =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (!(node instanceof HTMLElement)) throw new TypeError('The design layout mount needs an HTML element')
				const observer = new ResizeObserver(() => {
					const bounds = node.getBoundingClientRect()
					Queue.offerUnsafe(out, resized({height: bounds.height, width: bounds.width}))
				})
				observer.observe(node)
				return observer
			}),
			observer => Effect.sync(() => observer.disconnect())
		)
	)
)

function seamOf(node: HTMLElement, bounds: DOMRect, columns: boolean, rows: boolean) {
	const axis = Boolean.match(columns, {
		onFalse: () => Boolean.match(rows, {onFalse: Function.constUndefined, onTrue: Function.constant('rows' as const)}),
		onTrue: Function.constant('columns' as const)
	})
	if (axis === undefined) return undefined
	const style = getComputedStyle(node)
	function pixels(name: string) {
		return pipe(style.getPropertyValue(name), String.trim, String.replace(/px$/u, ''), Number.parse)
	}
	return Option.getOrUndefined(
		Option.map(Option.all({end: pixels('--design-segment-end'), start: pixels('--design-segment-start')}), span => ({
			axis,
			gap: Number.max(0, span.start - span.end),
			lead: Number.max(0, span.end - Boolean.match(columns, {onFalse: () => bounds.top, onTrue: () => bounds.left}))
		}))
	)
}

// Read the actual seam, including a zero-width fold. A flat viewport reserves nothing.
export const WatchWorkspace = Mount.makeStream('WatchDesignWorkspace', {args: {}}, (node: unknown) =>
	Stream.unwrap(
		Effect.map(Effect.serviceOption(WorkspaceFrame), workspace =>
			Stream.callback<ReturnType<typeof resized>>(out =>
				Effect.acquireRelease(
					Effect.sync(() => {
						if (!(node instanceof HTMLElement)) throw new TypeError('The workspace mount needs an HTML element')
						const enabled = Option.isSome(workspace) || node.classList.contains('design-regions')
						const columns = matchMedia('(horizontal-viewport-segments: 2)')
						const rows = matchMedia('(vertical-viewport-segments: 2)')
						function measure() {
							if (!(node instanceof HTMLElement)) return
							const bounds = node.getBoundingClientRect()
							const size = {height: bounds.height, width: bounds.width}
							if (!enabled) {
								Queue.offerUnsafe(out, resized(size))
								return
							}
							const seam = seamOf(node, bounds, columns.matches, rows.matches)
							Queue.offerUnsafe(out, resized({...size, web: {...(seam !== undefined && {seam})}}))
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
					}),
					release => Effect.sync(release)
				)
			)
		)
	)
)

export function secondaryRegion<M, R>(h: Html.H<M>, content: PaneContent<PaneLeaf<View.Input<M, R>>>) {
	return h.section
		.class('design-dock-pane design-region')
		.children(
			h.div.class('design-pane-scroll').children(h.div.class('design-detail-body').children(paneChildren(content)))
		)
}

export function primaryRows<C>(parts: ListParts, options: ListOptions<C>) {
	const rows = options.list.rows?.(
		parts.activeId,
		parts.wide && (options.region === undefined || parts.seam === undefined),
		parts.listRoomy
	)
	if (options.region === undefined || parts.seam !== undefined) return rows
	return [...paneChildren(rows ?? options.list.empty), ...paneChildren(options.region)]
}

function scrollFrame(box: HTMLElement) {
	return {height: box.clientHeight, limit: box.scrollHeight - box.clientHeight, width: box.clientWidth}
}

// A taller frame can temporarily clamp the scroll. Keep the requested offset until the user moves it.
const KeepPaneScroll = Mount.makeStream(
	'KeepDesignPaneScroll',
	{args: {item: Schema.optional(Schema.String)}},
	(box: HTMLElement) =>
		Stream.callback<never>(() =>
			Effect.acquireRelease(
				Effect.sync(() => {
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
					// An implicitly focusable scroller can lose focus when its content fits.
					function keepFocus() {
						if (box.parentElement?.classList.contains('design-explicit-detail') === true) {
							box.setAttribute('tabindex', '-1')
						}
					}
					function clearFocus() {
						box.removeAttribute('tabindex')
					}
					const observer = new ResizeObserver(restore)
					observer.observe(box)
					Array.forEach(box.children, child => observer.observe(child))
					box.addEventListener('focus', keepFocus)
					box.addEventListener('blur', clearFocus)
					box.addEventListener('scroll', remember)
					return () => {
						observer.disconnect()
						box.removeEventListener('focus', keepFocus)
						box.removeEventListener('blur', clearFocus)
						box.removeEventListener('scroll', remember)
						clearFocus()
					}
				}),
				release => Effect.sync(release)
			)
		)
)

// A hidden row cannot hold DOM focus. Use Back until the row is visible again.
const KeepPaneFocus = Mount.makeStream(
	'KeepDesignPaneFocus',
	{args: {item: Schema.UndefinedOr(Schema.String), wide: Schema.Boolean}},
	(node: HTMLElement, initial, changes) => {
		const previous = MutableRef.make(initial)
		const origin = MutableRef.make<HTMLElement | Absent>(undefined)
		return Stream.drain(
			Stream.tap(changes, next =>
				Effect.sync(() => {
					const prior = MutableRef.getAndSet(previous, next)
					if (prior.item !== next.item) MutableRef.set(origin, undefined)
					if (prior.item !== next.item || next.item === undefined || prior.wide === next.wide) return
					const active: Element | null = node.ownerDocument.activeElement
					const back = node.querySelector<HTMLElement>('.design-detail .design-back')
					if (next.wide) {
						const row = MutableRef.getAndSet(origin, undefined)
						if (active === back && row?.matches('[aria-current="true"], [data-design-rail] *') === true) row.focus()
					} else if (
						active instanceof HTMLElement &&
						active.closest('.design-list-pane')?.parentElement === node &&
						(active.dataset['motionKey'] === next.item || active.closest('[data-design-rail]') !== null) &&
						back !== null
					) {
						MutableRef.set(origin, active)
						back.focus({preventScroll: true})
					}
				})
			)
		)
	}
)

export function paneGrid<M>(h: Html.H<M>, parts: ListParts, hasRegion: boolean, fullWidth: boolean, item?: string) {
	return h.div
		.class(
			'design-panes',
			parts.bounded && !hasRegion && 'design-bounded',
			(parts.showSidebar || (hasRegion && parts.seam !== undefined)) && 'design-split'
		)
		.onMount(KeepPaneFocus({item, wide: parts.wide}))
		.attr('data-seam', parts.seam?.axis)
		.style(
			Option.match(Option.fromUndefinedOr(parts.seam), {
				onNone: () => ({maxInlineSize: fullWidth && 'none'}),
				onSome: seam => ({'--design-tracks': `${seam.lead}px ${seam.gap}px minmax(0, 1fr)`})
			})
		)
}

export function paneScroll<M>(h: Html.H<M>, retain: boolean, item?: string) {
	const scroll = h.div.key('scroll').class('design-pane-scroll')
	if (retain) return scroll.onMount(KeepPaneScroll({item}))
	return scroll
}

export type PaneSplit = {minimum: number; remainder: number}

export function splitBasis(split: PaneSplit, initial: string, width: number | Absent) {
	const limit = `calc(100% - ${split.remainder + DIVIDER}px)`
	return `0 0 clamp(min(${split.minimum}px, ${limit}), ${Option.match(Option.fromUndefinedOr(width), {
		onNone: () => initial,
		onSome: size => `${size}px`
	})}, ${limit})`
}

function paneElement(node: unknown) {
	if (!(node instanceof HTMLElement)) throw new TypeError('Expected adjacent panes')
	return node
}

const ResizePane = Mount.makeStream(
	'ResizeDesignPane',
	{args: {minimum: Schema.Finite, remainder: Schema.Finite}},
	(element: unknown, split) =>
		Stream.callback<number>(out =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const node = paneElement(element)
					const frame = paneElement(node.parentElement)
					const lead = paneElement(node.previousElementSibling)
					const drag = MutableRef.make<{pointer: number; offset: number} | Absent>(undefined)
					function maximum() {
						return Number.max(0, frame.clientWidth - split.remainder - DIVIDER)
					}
					function minimum() {
						return Number.min(split.minimum, maximum())
					}
					function measure() {
						if (node.hidden !== false) return
						node.setAttribute('aria-valuemin', `${minimum()}`)
						node.setAttribute('aria-valuemax', `${maximum()}`)
						node.setAttribute('aria-valuenow', `${Number.round(lead.getBoundingClientRect().width, 0)}`)
					}
					function move(width: number) {
						if (node.hidden !== false) return
						Queue.offerUnsafe(out, Number.clamp(width, {maximum: maximum(), minimum: minimum()}))
					}
					function pointerdown(event: PointerEvent) {
						if (event.button !== 0 || !event.isPrimary) return
						event.preventDefault()
						node.focus({preventScroll: true})
						node.setPointerCapture(event.pointerId)
						MutableRef.set(drag, {offset: event.clientX - lead.getBoundingClientRect().right, pointer: event.pointerId})
					}
					function pointermove(event: PointerEvent) {
						const current = MutableRef.get(drag)
						if (current?.pointer !== event.pointerId) return
						move(event.clientX - current.offset - lead.getBoundingClientRect().left)
					}
					function keydown(event: KeyboardEvent) {
						const width = lead.getBoundingClientRect().width
						if (event.key === 'ArrowLeft') move(width - 24)
						else if (event.key === 'ArrowRight') move(width + 24)
						else if (event.key === 'Home') move(minimum())
						else if (event.key === 'End') move(maximum())
						else return
						event.preventDefault()
					}
					function clearDrag() {
						MutableRef.set(drag, undefined)
					}
					node.addEventListener('keydown', keydown)
					node.addEventListener('lostpointercapture', clearDrag)
					node.addEventListener('pointerdown', pointerdown)
					node.addEventListener('pointermove', pointermove)
					const observer = new ResizeObserver(measure)
					observer.observe(lead)
					observer.observe(node)
					observer.observe(frame)
					return () => {
						observer.disconnect()
						node.removeEventListener('keydown', keydown)
						node.removeEventListener('lostpointercapture', clearDrag)
						node.removeEventListener('pointerdown', pointerdown)
						node.removeEventListener('pointermove', pointermove)
					}
				}),
				release => Effect.sync(release)
			)
		)
)

export function paneDivider<M>(
	h: Html.H<M>,
	parts: ListParts,
	split: PaneSplit,
	options: {label: string; controls: string; pane: PaneName; active: boolean}
) {
	return parts
		.watch(
			h.div,
			Mount.map(ResizePane(split), width => paneMoved({pane: options.pane, width}))
		)
		.key('divider')
		.attrs({
			'aria-controls': options.controls,
			'aria-label': options.label,
			'aria-orientation': 'vertical',
			role: 'separator'
		})
		.attr('tabindex', '0')
		.attr('hidden', Boolean.match(options.active, {onFalse: Function.constant(''), onTrue: Function.constUndefined}))
		.style({cursor: 'col-resize', flex: `0 0 ${DIVIDER}px`, position: 'relative', touchAction: 'none'})
		.children(
			h.span.style({
				backgroundColor: 'var(--design-rule)',
				inset: '0 auto 0 50%',
				pointerEvents: 'none',
				position: 'absolute',
				width: '1px'
			})
		)
}

// Keep both children in place while their shared scroll turns into two columns.
export function panePair<M, R>(
	h: Html.H<M>,
	parts: ListParts,
	options: {
		id: string
		label: string
		primaryLabel: string
		active: boolean
		visible: boolean
		split: PaneSplit
		pane: PaneName
		initial: string
		primary: View.Input<M, R>
		rail: View.Input<M, R>
	}
) {
	const scroll = {overflowY: 'auto', overscrollBehaviorY: 'contain'} as const
	const paired = Boolean.match(options.active, {onFalse: () => ({}), onTrue: () => ({...COLUMN, ...scroll})})
	return h.div
		.style(Boolean.match(options.active, {onFalse: () => ({}), onTrue: () => ({...COLUMN, display: 'flex'})}))
		.children(
			h.div
				.attr('aria-label', options.primaryLabel)
				.attr('id', options.id)
				.attr(
					'role',
					Boolean.match(options.active, {onFalse: Function.constUndefined, onTrue: Function.constant('region')})
				)
				.onMount(KeepPaneScroll({}))
				.style({
					...paired,
					flex: options.active && splitBasis(options.split, options.initial, parts.paneWidths[options.pane])
				})
				.children(options.primary),
			paneDivider(h, parts, options.split, {
				active: options.active,
				controls: options.id,
				label: `Resize ${options.primaryLabel}`,
				pane: options.pane
			}),
			h.section
				.attr('aria-label', options.label)
				.attr('data-design-rail', '')
				.attr(
					'hidden',
					Boolean.match(options.visible, {onFalse: Function.constant(''), onTrue: Function.constUndefined})
				)
				.onMount(KeepPaneScroll({}))
				.style(paired)
				.children(options.rail)
		)
}

// Takes focus when its element appears.
export const FocusNode = Mount.make('FocusDesignNode', {}, (node: unknown) =>
	Effect.sync(() => {
		if (node instanceof HTMLElement) node.focus()
		return Component.noop
	})
)

// The item a key moves to, among `last + 1` items from the focused one at `at`.
function itemAfter(key: string, at: number, last: number) {
	if (key === 'ArrowDown') return Boolean.match(at >= last, {onFalse: () => at + 1, onTrue: Function.constant(0)})
	if (key === 'ArrowUp') return Boolean.match(at <= 0, {onFalse: () => at - 1, onTrue: Function.constant(last)})
	if (key === 'Home') return 0
	if (key === 'End') return last
	return undefined
}

function menuItem(menu: HTMLElement, target: MouseEvent['target']) {
	return (
		target instanceof Element && menu.contains(target) && target.closest('.design-menu-item:not(:disabled)') !== null
	)
}

function menuReturn(menu: HTMLElement) {
	const origin = menu.parentElement?.querySelector<HTMLElement>('[data-menu-origin]')
	if (Predicate.isNotNullish(origin)) return origin
	if (menu.previousElementSibling instanceof HTMLElement) return menu.previousElementSibling
	return undefined
}

// Native auto popovers still own Escape and light dismissal; the menu owns focus and item navigation.
export const NavigateMenu = Mount.makeStream(
	'NavigateDesignMenu',
	{args: {}, beforeCommit: true},
	(node: HTMLElement) =>
		Stream.callback<never>(() =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const returnTo = MutableRef.make<HTMLElement | Absent>(undefined)
					function onKeyDown(event: KeyboardEvent) {
						const items = Array.fromIterable(node.querySelectorAll<HTMLElement>('.design-menu-item:not(:disabled)'))
						const next = itemAfter(
							event.key,
							pipe(
								items,
								Array.findFirstIndex(item => item === document.activeElement),
								Option.getOrElse(Function.constant(-1))
							),
							items.length - 1
						)
						if (next === undefined) return
						event.preventDefault()
						items[next]?.focus()
					}
					function onClick(event: MouseEvent) {
						if (!menuItem(node, event.target)) return
						const trigger = MutableRef.get(returnTo) ?? menuReturn(node)
						node.hidePopover()
						trigger?.focus({preventScroll: true})
					}
					function onBeforeToggle(event: ToggleEvent) {
						if (event.newState !== 'open') {
							removeEventListener('click', onClick, true)
							return
						}
						// Handle activation before the host's document listener can disable the chosen item.
						addEventListener('click', onClick, true)
						const active: Document['activeElement'] = document.activeElement
						if (
							active instanceof HTMLElement &&
							node.parentElement?.contains(active) === true &&
							!node.contains(active)
						) {
							MutableRef.set(returnTo, active)
							active.setAttribute('data-menu-origin', '')
							return
						}
						const anchor = menuReturn(node)
						MutableRef.set(returnTo, anchor)
						anchor?.setAttribute('data-menu-origin', '')
					}
					function onToggle(event: ToggleEvent) {
						if (event.newState === 'open') {
							node.querySelector<HTMLElement>('.design-menu-item:not(:disabled)')?.focus()
							return
						}
						const anchor = MutableRef.get(returnTo)
						anchor?.removeAttribute('data-menu-origin')
						if (document.activeElement === document.body || node.contains(document.activeElement)) {
							anchor?.focus({preventScroll: true})
						}
					}
					node.addEventListener('keydown', onKeyDown)
					node.addEventListener('beforetoggle', onBeforeToggle)
					node.addEventListener('toggle', onToggle)
					return {onBeforeToggle, onClick, onKeyDown, onToggle, returnTo}
				}),
				handlers =>
					Effect.sync(() => {
						node.removeEventListener('keydown', handlers.onKeyDown)
						node.removeEventListener('beforetoggle', handlers.onBeforeToggle)
						node.removeEventListener('toggle', handlers.onToggle)
						removeEventListener('click', handlers.onClick, true)
						MutableRef.get(handlers.returnTo)?.removeAttribute('data-menu-origin')
					})
			)
		)
)

type FocusedField = {field: HTMLInputElement; form: HTMLFormElement}

function sheetOpener(active: Document['activeElement'], last: FocusedField | Absent) {
	if (active === document.body && last !== undefined && !last.field.isConnected && last.form.isConnected) {
		const replacement = last.form.elements.namedItem(last.field.name)
		if (replacement instanceof HTMLElement) return replacement
	}
	if (!(active instanceof HTMLElement) || active === document.body) return undefined
	return Option.match(Option.fromNullishOr(active.closest<HTMLElement>('.design-menu')), {
		onNone: () => active,
		onSome: menuReturn
	})
}

// Capture the opener before the browser closes its popover and moves focus into the dialog.
export const RestoreSheetFocus = Mount.makeStream('RestoreDesignSheetFocus', {args: {}}, (node: HTMLElement) =>
	Stream.callback<never>(() =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const openers = new WeakMap<HTMLDialogElement, HTMLElement>()
				const focusedField = MutableRef.make<FocusedField | Absent>(undefined)
				function rememberField(event: FocusEvent) {
					const field: Event['target'] = event.target
					if (field instanceof HTMLInputElement && field.form !== null && field.name !== '') {
						MutableRef.set(focusedField, {field, form: field.form})
					} else {
						MutableRef.set(focusedField, undefined)
					}
				}
				function beforeToggle(event: ToggleEvent) {
					const dialog: Event['target'] = event.target
					if (!(dialog instanceof HTMLDialogElement)) return
					if (event.newState === 'open') {
						const opener = sheetOpener(document.activeElement, MutableRef.get(focusedField))
						if (opener !== undefined) openers.set(dialog, opener)
						return
					}
					const opener = openers.get(dialog)
					openers.delete(dialog)
					if (opener === undefined) return
					requestAnimationFrame(() => {
						if (opener.isConnected && document.activeElement === document.body) {
							opener.focus({preventScroll: true})
						}
					})
				}
				node.addEventListener('beforetoggle', beforeToggle, true)
				node.addEventListener('focusin', rememberField)
				return {beforeToggle, rememberField}
			}),
			handlers =>
				Effect.sync(() => {
					node.removeEventListener('beforetoggle', handlers.beforeToggle, true)
					node.removeEventListener('focusin', handlers.rememberField)
				})
		)
	)
)
