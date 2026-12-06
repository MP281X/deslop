import {Boolean, Function, Schema, Stream} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {packageView} from './swift-view.ts'

import type {MirrorBar, MirrorTick} from '#src/shared/chart.ts'

export type MirrorOptions = {
	// Each half's bars, one slot apart, every stack in the order drawn outward from the centre line; `y` is a fraction of the half's height.
	readonly down: readonly MirrorBar[]
	// What the chart says when the range drew no bar.
	readonly empty?: string
	// What a finger dragging across names for each slot, such as its time; the chart itself moves the rule and shows it.
	readonly readouts: readonly string[]
	// The slots a red line marks.
	readonly restarts?: readonly number[]
	// A chart in a row only scrubs: a tap passes through to the row.
	readonly scrubs?: boolean
	readonly slots: number
	// What the bars span, such as the range: a new span starts with no slot marked.
	readonly span?: string
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	readonly up: readonly MirrorBar[]
	// A chart of one half filling the whole height.
	readonly whole?: boolean
}

type SlotEvent = typeof SlotEvent.Type
const SlotEvent = Schema.Struct({slot: Schema.Int})
// The slot a finger dragging across is on, -1 once it lifts.
type ScrubEvent = typeof ScrubEvent.Type
const ScrubEvent = Schema.Struct({scrub: Schema.Int})

const chart = packageView('MirrorChartView', {
	topScrub: (node, payload: unknown, host) => host.fire(node, 'scrub', payload),
	topSelect: (node, payload: unknown, host) => host.fire(node, 'select', payload)
})

// Two stacked bar charts back to back, such as CPU above and memory below one centre line. Every chart drawn with the same slots lines up with the others.
export function MirrorChart<M>(options: MirrorOptions, pick: View.Part<string, [event: string]>) {
	return pick(
		chart<M>()
			.prop('up', options.up)
			.prop('down', options.down)
			.prop('slots', options.slots)
			.prop('ticks', options.ticks)
			.prop('readouts', options.readouts)
			.prop('restarts', options.restarts ?? [])
			.prop('scrubs', options.scrubs === true)
			.prop('whole', options.whole === true)
			.prop('span', options.span ?? '')
			.prop('empty', options.empty ?? 'Nothing in this range'),
		'select'
	)
}

type Bounds = typeof Bounds.Type
const Bounds = Schema.Struct({onGeometryChange: Schema.Struct({height: Schema.Finite})})

const BoardMessage = UiSchema.TaggedEnum({
	Moment: {slot: Schema.Finite},
	Scrubbed: {slot: Schema.UndefinedOr(Schema.Finite)},
	Shown: {span: Schema.String},
	Sized: {height: Schema.Finite}
})

// The moment chosen by a tap, or the one a finger dragging across is on, as the calendar slot it lies in, and the pane's height; no moment chosen means the busiest. Each span shown, such as a range, starts unmarked, even one shown before: the span is followed in the model, not a key, so a board kept across ranges redraws in place.
export const BoardState = Component.define({
	message: BoardMessage,
	model: Schema.Struct({
		height: Schema.Finite,
		scrub: Schema.UndefinedOr(Schema.Finite),
		slot: Schema.UndefinedOr(Schema.Finite),
		span: Schema.String
	}),
	name: 'DeslopBoard',
	props: Schema.Struct({first: Schema.Finite, span: Schema.optionalKey(Schema.String)}),
	restore: false
}).make({
	init: () => ({height: 0, scrub: undefined, slot: undefined, span: ''}),
	parts: (p, state) => ({
		height: state.height,
		measure: p.part(el =>
			el.on('globalEvent', payload => {
				if (!Schema.is(Bounds)(payload)) return undefined
				return BoardMessage.Sized({height: payload.onGeometryChange.height})
			})
		),
		pick: p.part((el, event: string) =>
			el
				.on(event, payload => {
					// The slot a tap on the chart names.
					if (!Schema.is(SlotEvent)(payload)) return undefined
					return BoardMessage.Moment({slot: p.props.first + payload.slot})
				})
				.on('scrub', payload => {
					if (!Schema.is(ScrubEvent)(payload)) return undefined
					return BoardMessage.Scrubbed({
						slot: Boolean.match(payload.scrub < 0, {
							onFalse: () => p.props.first + payload.scrub,
							onTrue: Function.constUndefined
						})
					})
				})
		),
		slot: state.scrub ?? state.slot
	}),
	subscriptions: $ => [Subscription.make('span', $.props.span ?? '', span => Stream.make(BoardMessage.Shown({span})))],
	update: {
		// A second tap on the moment chosen goes back to the busiest.
		Moment: ($, message) =>
			$.evolve({
				slot: Boolean.match($.model.slot === message.slot, {
					onFalse: Function.constant(message.slot),
					onTrue: Function.constUndefined
				})
			}),
		Scrubbed: ($, message) => {
			if (message.slot === $.model.scrub) return $.model
			return $.evolve({scrub: Function.constant(message.slot)})
		},
		Shown: ($, message) => {
			if (message.span === $.model.span) return $.model
			return $.evolve({
				scrub: Function.constUndefined,
				slot: Function.constUndefined,
				span: Function.constant(message.span)
			})
		},
		Sized: ($, message) => {
			if (message.height === $.model.height) return $.model
			return $.evolve({height: message.height})
		}
	}
})
