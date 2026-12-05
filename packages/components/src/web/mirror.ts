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

// Where each key the chart answers to moves the shown slot of `slots` to.
const KEYS: Readonly<Record<string, (index: number, slots: number) => number>> = {
	ArrowLeft: index => index - 1,
	ArrowRight: index => index + 1,
	End: (_index, slots) => slots - 1,
	Home: Function.constant(0)
}

// The slot a click on the chart lands in, or the arrow keys move to from the slot the chart shows.
const Tap = Mount.makeStream('DeslopMirrorTap', {args: {}}, (node: unknown) =>
	watch<MirrorTap>(out => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The mirror chart needs an HTML element')
		const plot = node
		function tap(event: MouseEvent) {
			const bounds = plot.getBoundingClientRect()
			if (bounds.width <= 0) return
			Option.map(Number.parse(plot.dataset['slots'] ?? ''), slots =>
				Queue.offerUnsafe(out, {
					index: Number.clamp(Math.floor(((event.clientX - bounds.left) / bounds.width) * slots), {
						maximum: slots - 1,
						minimum: 0
					}),
					keyed: false
				})
			)
		}
		function key(event: KeyboardEvent) {
			if (event.altKey || event.ctrlKey || event.metaKey) return
			Option.map(
				Option.all({
					index: Number.parse(plot.dataset['index'] ?? ''),
					slots: Number.parse(plot.dataset['slots'] ?? ''),
					target: Option.fromUndefinedOr(KEYS[event.key])
				}),
				found => {
					event.preventDefault()
					Queue.offerUnsafe(out, {
						index: Number.clamp(found.target(found.index, found.slots), {maximum: found.slots - 1, minimum: 0}),
						keyed: true
					})
				}
			)
		}
		plot.addEventListener('click', tap)
		plot.addEventListener('keydown', key)
		return () => {
			plot.removeEventListener('click', tap)
			plot.removeEventListener('keydown', key)
		}
	})
)

export type MirrorOptions = {
	readonly down: readonly MirrorBar[]
	// A CSS length: the height of both halves and the gap between them.
	readonly height: string
	readonly label: string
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
			'aria-label': options.label,
			'data-slots': String.String(options.slots),
			...Option.match(Option.fromUndefinedOr(options.moment), {
				onNone: () => ({role: 'img'}),
				onSome: moment => ({
					'aria-valuemax': String.String(options.slots - 1),
					'aria-valuemin': '0',
					'aria-valuenow': String.String(moment.index),
					'aria-valuetext': moment.text,
					'data-index': String.String(moment.index),
					role: 'slider',
					tabindex: '0'
				})
			})
		})
		.children(half(h, options.up, options.slots, true), half(h, options.down, options.slots, false))
	return h.div
		.class('design-mirror')
		.attr(
			'data-scale',
			Boolean.match(options.scale === undefined, {onFalse: Function.constant(''), onTrue: Function.constUndefined})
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
			]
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
