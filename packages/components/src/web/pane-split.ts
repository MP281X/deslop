import {MutableRef, Number, Option, Queue, Schema, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {KeepPaneScroll, watch} from './layout.ts'

import {paneMoved} from '#src/shared/panes.ts'
import type {ListParts, PaneName} from '#src/shared/panes.ts'

const DIVIDER = 8
const COLUMN = {flex: '1', minHeight: '0', minWidth: '0'} as const

export type PaneSplit = {minimum: number; remainder: number}

export function splitBasis(split: PaneSplit, initial: string, width: Option.Option<number>) {
	const limit = `calc(100% - ${split.remainder + DIVIDER}px)`
	return `0 0 clamp(min(${split.minimum}px, ${limit}), ${Option.match(width, {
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
		watch<number>(out => {
			const node = paneElement(element)
			const frame = paneElement(node.parentElement)
			const lead = paneElement(node.previousElementSibling)
			const drag = MutableRef.make(Option.none<{offset: number; pointer: number}>())
			function maximum() {
				return Number.max(0, frame.clientWidth - split.remainder - DIVIDER)
			}
			function minimum() {
				return Number.min(split.minimum, maximum())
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
				MutableRef.set(
					drag,
					Option.some({offset: event.clientX - lead.getBoundingClientRect().right, pointer: event.pointerId})
				)
			}
			// A drag follows its pointer until the divider loses the pointer's capture.
			function pointermove(event: PointerEvent) {
				if (event.type === 'lostpointercapture') {
					MutableRef.set(drag, Option.none())
					return
				}
				pipe(
					MutableRef.get(drag),
					Option.filter(current => current.pointer === event.pointerId),
					Option.map(current => move(event.clientX - current.offset - lead.getBoundingClientRect().left))
				)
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
			node.addEventListener('keydown', keydown)
			node.addEventListener('lostpointercapture', pointermove)
			node.addEventListener('pointerdown', pointerdown)
			node.addEventListener('pointermove', pointermove)
			const observer = new ResizeObserver(() => {
				if (node.hidden !== false) return
				node.setAttribute('aria-valuemin', `${minimum()}`)
				node.setAttribute('aria-valuemax', `${maximum()}`)
				node.setAttribute('aria-valuenow', `${Number.round(lead.getBoundingClientRect().width, 0)}`)
			})
			observer.observe(lead)
			observer.observe(node)
			observer.observe(frame)
			return () => {
				observer.disconnect()
				node.removeEventListener('keydown', keydown)
				node.removeEventListener('lostpointercapture', pointermove)
				node.removeEventListener('pointerdown', pointerdown)
				node.removeEventListener('pointermove', pointermove)
			}
		})
)

export function paneDivider<M>(
	h: Html.H<M>,
	parts: ListParts,
	split: PaneSplit,
	options: {active: boolean; controls: string; label: string; pane: PaneName}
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
		.attr('hidden', options.active ? undefined : '')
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
		active: boolean
		id: string
		initial: string
		label: string
		pane: PaneName
		primary: View.Input<M, R>
		primaryLabel: string
		rail: View.Input<M, R>
		split: PaneSplit
		visible: boolean
	}
) {
	const scroll = {overflowY: 'auto', overscrollBehaviorY: 'contain'} as const
	const paired = options.active ? {...COLUMN, ...scroll} : {}
	return h.div.style(options.active ? {...COLUMN, display: 'flex'} : {}).children(
		h.div
			.attr('aria-label', options.primaryLabel)
			.attr('id', options.id)
			.attr('role', options.active ? 'region' : undefined)
			.onMount(KeepPaneScroll({item: Option.none()}))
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
			.attr('hidden', options.visible ? undefined : '')
			.onMount(KeepPaneScroll({item: Option.none()}))
			.style(paired)
			.children(options.rail)
	)
}
