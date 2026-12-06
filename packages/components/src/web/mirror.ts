import './mirror.css'

import {Array, Boolean, Function, Match, Number, Option, Queue, Record, Schema, String, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {watch} from './layout.ts'

import {mirrorSpans} from '#src/shared/chart.ts'
import type {MirrorBar, MirrorTick} from '#src/shared/chart.ts'

// A bar fills this much of its slot, leaving the rest as the gap to the next.
const BAR = 0.62
// A bar's brightness is drawn in these steps, so bars of one colour and brightness share a path.
const LEVELS = 16

// A chosen slot, and whether the keyboard chose it.
export type MirrorTap = {readonly index: number; readonly keyed: boolean}

// The slot the chart's range lands on.
const Tap = Mount.makeStream('DeslopMirrorTap', {args: {}}, (node: unknown) =>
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
		function down(event: Event) {
			press.keyed = event.type === 'keydown'
			press.moved = false
		}
		function change(event: Event) {
			press.moved = true
			offer(event)
		}
		// A tap on the moment already chosen leaves the range where it is, so only its click can name it again.
		function click(event: Event) {
			if (!press.moved) offer(event)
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
	// Data that is no longer current: the chart is dimmed and answers no tap or key.
	readonly held?: boolean
	// A CSS length: the height of both halves and the gap between them.
	readonly height: string
	readonly label: string
	// What each colour stands for, under the axis; none leaves it out.
	readonly legend?: readonly {readonly color: string; readonly label: string}[]
	// The moment the chart shows: its slot and what it reads there. Given, the chart is one slider the arrow keys move; none leaves it a picture.
	readonly moment?: {readonly index: number; readonly text: string}
	// What the gutter beside the plot names: each half and its scale; none leaves the gutter out.
	readonly scale?: {
		readonly down: {readonly name: string; readonly scale: string}
		readonly up: {readonly name: string; readonly scale: string}
	}
	readonly slots: number
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	readonly up: readonly MirrorBar[]
	// The chart's tap, from a component's part.
	readonly watch?: View.Part<string, [mount: Mount.Issued<MirrorTap, never, unknown, MirrorTap>]>
	// A chart of one half filling the whole height.
	readonly whole?: boolean
}

function half<M>(h: Html.H<M>, bars: readonly MirrorBar[], slots: number, up: boolean) {
	const groups = pipe(
		mirrorSpans(bars),
		Array.map(span => ({...span, level: Number.round(span.opacity * LEVELS, 0)})),
		Array.groupBy(span => `${span.color}|${span.level}`)
	)
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: Boolean.match(up, {
				onFalse: Function.constant('design-mirror-down'),
				onTrue: Function.constant('design-mirror-up')
			}),
			preserveAspectRatio: 'none',
			viewBox: `0 0 ${slots} 100`
		})
		.children(
			Array.map(Record.toEntries(groups), entry => {
				const first = Array.headNonEmpty(entry[1])
				return h
					.el('path')
					.key(entry[0])
					.attrs({
						d: pipe(
							entry[1],
							Array.map(span => {
								const top = Boolean.match(up, {onFalse: () => span.from * 100, onTrue: () => (1 - span.to) * 100})
								return `M${(span.x + (1 - BAR) / 2).toFixed(2)} ${top.toFixed(2)}h${BAR}v${((span.to - span.from) * 100).toFixed(2)}h-${BAR}z`
							}),
							Array.join('')
						),
						style: `fill:${first.color};opacity:${(first.level / LEVELS).toFixed(2)}`
					})
			})
		)
}

// Two stacked bar charts back to back, such as CPU above and memory below one centre line. Every chart drawn with the same slots lines up with the others.
export function MirrorChart<M>(h: Html.H<M>, options: MirrorOptions) {
	const plot = h.div
		.class('design-mirror-plot')
		.attrs({
			'data-slots': String.String(options.slots),
			...Option.match(Option.fromUndefinedOr(options.moment), {
				onNone: () => ({'aria-label': options.label, role: 'img'}),
				onSome: moment => ({'data-index': String.String(moment.index)})
			})
		})
		.children(
			half(h, options.up, options.slots, true),
			options.whole !== true && half(h, options.down, options.slots, false),
			options.moment !== undefined &&
				h.input
					.key('scrub')
					.class('design-scrub')
					.attrs({
						'aria-label': options.label,
						'aria-valuetext': options.moment.text,
						max: String.String(options.slots - 1),
						min: '0',
						step: '1',
						type: 'range'
					})
					.value(String.String(options.moment.index))
		)
	return h.div
		.class('design-mirror')
		.attr(
			'data-scale',
			Boolean.match(options.scale === undefined, {onFalse: Function.constant(''), onTrue: Function.constUndefined})
		)
		.attr(
			'data-held',
			Boolean.match(options.held === true, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
		)
		.style({'--mirror-height': options.height})
		.children(
			options.scale !== undefined && [
				h.div
					.key('scale')
					.class('design-mirror-scale')
					.attr('aria-hidden', 'true')
					.children(
						h.span
							.class('design-mirror-up-name')
							.children(h.span.children(options.scale.up.name), options.scale.up.scale),
						h.span.class('design-mirror-middle').children(options.scale.down.name),
						h.span.class('design-mirror-down-scale').children(options.scale.down.scale)
					)
			],
			Option.match(Option.fromUndefinedOr(options.watch), {
				onNone: Function.constant(plot),
				onSome: watching => watching(plot, Tap({}))
			}),
			!Array.isReadonlyArrayEmpty(options.ticks) && [
				h.div
					.key('ticks')
					.class('design-mirror-ticks')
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
										Match.when(options.slots - 1, Function.constant('end')),
										Match.orElse(Function.constUndefined)
									)
								)
								.children(tick.label)
						)
					)
			],
			options.legend !== undefined &&
				!Array.isReadonlyArrayEmpty(options.legend) &&
				h.ul
					.key('legend')
					.class('design-mirror-legend')
					.attr('aria-hidden', 'true')
					.children(
						Array.map(options.legend, entry =>
							h.li.key(entry.label).style({'--legend-color': entry.color}).children(entry.label)
						)
					)
		)
}

const BoardMessage = UiSchema.TaggedEnum({Moment: {keyed: Schema.Boolean, range: Schema.String, slot: Schema.Finite}})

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
			Option.map(found => found.slot),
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
