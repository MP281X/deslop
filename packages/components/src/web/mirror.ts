import './mirror.css'

import {Array, Function, Match, Number, Option, Predicate, Queue, Record, Schema, String, Struct, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {watch} from './layout.ts'

import {mirrorSpans} from '#src/shared/slots.ts'
import type {MirrorBar, MirrorTick} from '#src/shared/slots.ts'
import {colors} from '#src/shared/tokens.ts'
import {fill, passive, positioned, stack} from '#src/web/styles.ts'

// A bar fills this much of its slot, leaving the rest as the gap to the next.
const BAR = 0.62
// The round steps a gridline may take, times a power of ten.
const STEPS = [1, 2, 2.5, 5, 10]

// A chosen slot, and whether the keyboard chose it.
export type MirrorTap = {readonly index: number; readonly keyed: boolean}

// The slot the chart's range lands on.
export const Tap = Mount.makeStream('DeslopMirrorTap', {args: {}}, (node: unknown) =>
	watch<MirrorTap>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The mirror chart needs an HTML element')
		const plot = node
		// The range inside the plot moves by pointer or keys; the last press says which, and whether it moved the range.
		const press = {keyed: false, moved: false}
		function offer(event: Event) {
			if (event.target instanceof HTMLInputElement) {
				Option.map(Number.parse(event.target.value), index => {
					Queue.offerUnsafe(out, {index, keyed: press.keyed})
				})
			}
		}
		// A held chart keeps its slider, so focus stays on it, but no key or tap moves it.
		function held() {
			return Predicate.isNotNull(plot.closest('[data-held]'))
		}
		function down(event: Event) {
			if (held()) {
				if (event instanceof KeyboardEvent && event.key !== 'Tab') event.preventDefault()
				return
			}
			press.keyed = event.type === 'keydown'
			press.moved = false
		}
		function change(event: Event) {
			if (held()) return
			press.moved = true
			offer(event)
		}
		// A tap on the moment already chosen leaves the range where it is, so only its click can name it again.
		function click(event: Event) {
			if (!press.moved && !held()) offer(event)
		}
		plot.addEventListener('pointerdown', down)
		plot.addEventListener('keydown', down)
		plot.addEventListener('input', change)
		plot.addEventListener('click', click)
		return () => {
			plot.removeEventListener('pointerdown', down)
			plot.removeEventListener('keydown', down)
			plot.removeEventListener('input', change)
			plot.removeEventListener('click', click)
		}
	})
)

export type MirrorOptions = {
	readonly down: readonly MirrorBar[]
	// Round gridlines over a whole chart, each labelled by this, and the bars drawn to that scale.
	readonly grid?: (value: number) => string
	// A CSS length: the height of both halves and the gap between them.
	readonly height: `${number}px` | `clamp(${number}px, ${number}dvh, ${number}px)`
	// Data that is no longer current: the chart is dimmed, says it is updating and answers no tap or key.
	readonly held?: boolean
	readonly label: string
	// The moment the chart shows: its slot and what it reads there. Given, the chart is one slider the arrow keys move; none leaves it a picture.
	readonly moment?: {readonly index: number; readonly text: string}
	// The slot a tap chose, marked behind its bar.
	readonly picked?: number | undefined
	readonly slots: number
	// A summary keeps the full chart scale and omits the axes.
	readonly summary?: boolean
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	readonly up: readonly MirrorBar[]
	// The chart's tap, from a component's part.
	readonly watch?: View.Part<string, [mount: Mount.Issued<MirrorTap, never, unknown, MirrorTap>]>
}

export function chartSlider<M>(
	h: Html.H<M>,
	options: {readonly held?: boolean; readonly label: string; readonly slots: number},
	moment: NonNullable<MirrorOptions['moment']>
) {
	const held = options.held === true
	return h.input
		.key('scrub')
		.class('design-scrub')
		.style({
			...fill,
			appearance: 'none',
			background: 'transparent',
			blockSize: '100%',
			cursor: 'crosshair',
			inlineSize: '100%',
			margin: '0',
			opacity: '0',
			touchAction: 'pan-y',
			zIndex: '2'
		})
		.attrs({
			'aria-disabled': held ? 'true' : undefined,
			'aria-label': options.label,
			'aria-valuetext': held ? `${moment.text}, updating` : moment.text,
			max: String.String(Number.decrement(options.slots)),
			min: '0',
			step: '1',
			type: 'range'
		})
		.value(String.String(moment.index))
}

function half<M>(h: Html.H<M>, bars: readonly MirrorBar[], slots: number, options: {readonly up: boolean}) {
	// Bars of one colour share a path.
	const groups = Array.groupBy(mirrorSpans(bars), Struct.get('color'))
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: options.up ? 'design-mirror-up' : 'design-mirror-down',
			preserveAspectRatio: 'none',
			viewBox: `0 0 ${slots} 100`
		})
		.children(
			Array.map(Record.toEntries(groups), entry =>
				h
					.el('path')
					.key(entry[0])
					.attrs({
						d: pipe(
							entry[1],
							Array.map(span => {
								const top = options.up ? (1 - span.to) * 100 : span.from * 100
								// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- an SVG path's h command after a coordinate, not an hour.
								return `M${(span.x + (1 - BAR) / 2).toFixed(2)} ${top.toFixed(2)}h${BAR}v${((span.to - span.from) * 100).toFixed(2)}h-${BAR}z`
							}),
							Array.join('')
						),
						style: `fill:${entry[0]}`
					})
			)
		)
}

// Round steps from zero over the tallest stack in a half, such as 0, 1M, 2M and 3M.
function gridOf(bars: readonly MirrorBar[], format: (value: number) => string, minSteps: number) {
	const most = Number.max(
		1,
		pipe(
			Array.groupBy(bars, bar => String.String(bar.x)),
			Record.values,
			Array.map(column => Number.sumAll(Array.map(column, Struct.get('value')))),
			Array.reduce(0, Number.max)
		)
	)
	const power = 10 ** Math.floor(Math.log10(most / minSteps))
	// Counts never step by a fraction, so 2.5 is no step below 10.
	const step = Number.max(
		1,
		pipe(
			Array.findFirst(STEPS, size => (size * power) % 1 === 0 && size * power >= most / minSteps),
			Option.getOrElse(Function.constant(10)),
			size => size * power
		)
	)
	const top = step * Number.max(minSteps, Math.ceil(most / step))
	return {format, lines: Array.makeBy(Number.increment(Number.round(top / step, 0)), index => index * step), top}
}

// Two stacked bar charts back to back, such as CPU above and memory below one centre line. Every chart drawn with the same slots lines up with the others.
export function MirrorChart<M>(h: Html.H<M>, options: MirrorOptions) {
	// The chart fills its height with one half, and mirrors about the centre line once the lower half carries bars.
	const hasDown = Array.some(options.down, bar => bar.y > 0)
	const grid = Option.map(Option.fromUndefinedOr(options.grid), format => gridOf(options.up, format, 3))
	const downGrid = Option.flatMap(Option.fromUndefinedOr(options.grid), format =>
		hasDown ? Option.some(gridOf(options.down, format, 1)) : Option.none()
	)
	const up = Option.match(grid, {
		onNone: () => options.up,
		onSome: found => Array.map(options.up, bar => ({...bar, y: bar.value / found.top}))
	})
	const down = Option.match(downGrid, {
		onNone: () => options.down,
		onSome: found => Array.map(options.down, bar => ({...bar, y: bar.value / found.top}))
	})
	const upperHalf = h.div.class('design-mirror-half').children(
		...Option.toArray(
			Option.map(grid, found =>
				h.div
					.key('grid')
					.class('design-mirror-grid')
					.style(passive)
					.attr('aria-hidden', 'true')
					.children(
						// Each line carries its label, out in the gutter at the plot's end.
						Array.map(found.lines, value =>
							h.span
								.key(String.String(value))
								.style({'--at': String.String(value / found.top)})
								.children(h.span.children(found.format(value)))
						)
					)
			)
		),
		half(h, up, options.slots, {up: true})
	)
	const lowerHalf =
		hasDown &&
		h.div.class('design-mirror-half design-mirror-lower').children(
			...Option.toArray(
				Option.map(downGrid, found =>
					h.div
						.key('down-grid')
						.class('design-mirror-grid')
						.style(passive)
						.attr('aria-hidden', 'true')
						.children(
							h.span
								.key('peak')
								.style({'--at': '1'})
								.children(h.span.children(found.format(found.top)))
						)
				)
			),
			half(h, down, options.slots, {up: false})
		)
	const held = options.held === true
	const plot = h.div
		.class('design-mirror-plot')
		.style({...stack, ...positioned, gap: '0', gridColumn: '-2', gridRow: '1'})
		.attrs({
			'data-slots': String.String(options.slots),
			...Option.match(Option.fromUndefinedOr(options.moment), {
				onNone: () => ({'aria-label': held ? `${options.label}, updating` : options.label, role: 'img'}),
				onSome: moment => ({'data-index': String.String(moment.index)})
			})
		})
		.children(
			Predicate.isNotUndefined(options.picked) &&
				h.span
					.key('picked')
					.attr('aria-hidden', 'true')
					.style({
						...passive,
						'--at': String.String(options.picked / options.slots),
						'--width': String.String(1 / options.slots),
						background: 'color-mix(in srgb, var(--ink) 10%, transparent)',
						borderRadius: '0',
						insetBlock: '0',
						left: 'calc(var(--at) * 100%)',
						position: 'absolute',
						width: 'calc(var(--width) * 100%)'
					}),
			upperHalf,
			lowerHalf,
			// A held chart keeps its slider in place, so focus on it survives the next read; it reads as updating and moves no more.
			Predicate.isNotUndefined(options.moment) && chartSlider(h, options, options.moment)
		)
	return h.div
		.class('design-mirror')
		.attr('data-summary', options.summary === true ? '' : undefined)
		.attr('data-held', held ? '' : undefined)
		.attr('data-grid', Option.isSome(grid) ? '' : undefined)
		.style({'--mirror-height': options.height, color: colors.ink3, font: '400 13px/20px var(--font-sans)'})
		.children(
			Option.match(Option.fromUndefinedOr(options.watch), {
				onNone: Function.constant(plot),
				onSome: watching => watching(plot, Tap({}))
			}),
			options.summary !== true &&
				!Array.isReadonlyArrayEmpty(options.ticks) && [
					h.div
						.key('ticks')
						.class('design-mirror-ticks')
						.style({gridColumn: '-2', gridRow: '2', height: '22px'})
						.attr('aria-hidden', 'true')
						.children(
							Array.map(options.ticks, tick =>
								h.span
									.key(String.String(tick.x))
									.style({'--at': String.String((tick.x + 0.5) / options.slots)})
									.attr(
										'data-edge',
										pipe(
											Match.value(tick.x),
											Match.when(0, Function.constant('start')),
											Match.when(Number.decrement(options.slots), Function.constant('end')),
											Match.orElse(Function.constUndefined)
										)
									)
									.children(tick.label)
							)
						)
				]
		)
}

export type BoardMessage = typeof BoardMessage.Type
export const BoardMessage = UiSchema.TaggedEnum({
	Moment: {keyed: Schema.Boolean, range: Schema.String, slot: Schema.Finite}
})

// The moment chosen by a tap or the arrow keys, as the calendar slot it lies in and the range it was chosen in; no moment chosen in the range means the busiest. The range is part of the model, not a key, so choosing one leaves the header and its focus where they are.
export const BoardState = Component.define({
	message: BoardMessage,
	model: Schema.Option(Schema.Struct({range: Schema.String, slot: Schema.Finite})),
	name: 'DeslopBoard',
	props: Schema.Struct({first: Schema.Finite, range: Schema.String}),
	restore: false
}).make({
	init: Option.none,
	parts: (p, chosen) => ({
		slot: pipe(
			chosen,
			Option.filter(found => found.range === p.props.range),
			Option.map(Struct.get('slot')),
			Option.getOrUndefined
		),
		watch: p.part((el, mount: Mount.Issued<MirrorTap, never, unknown, MirrorTap>) =>
			el.onMount(
				Mount.map(mount, tap =>
					BoardMessage.Moment({keyed: tap.keyed, range: p.props.range, slot: p.props.first + tap.index})
				)
			)
		)
	}),
	update: {
		// A second tap on the moment chosen goes back to the busiest; the keyboard only moves it.
		Moment: ($, message) =>
			$.set(
				Option.liftPredicate(
					{range: message.range, slot: message.slot},
					next =>
						message.keyed || !Option.exists($.model, found => found.range === next.range && found.slot === next.slot)
				)
			)
	}
})
