import {Boolean, Function, Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'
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
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	readonly up: readonly MirrorBar[]
	// A chart of one half filling the whole height.
	readonly whole?: boolean
}

type SlotEvent = typeof SlotEvent.Type
const SlotEvent = Schema.Struct({slot: Schema.Int})

const chart = packageView('MirrorChartView', {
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
			.prop('empty', options.empty ?? 'Nothing in this range'),
		'select'
	)
}

type Bounds = typeof Bounds.Type
const Bounds = Schema.Struct({onGeometryChange: Schema.Struct({height: Schema.Finite})})

const BoardMessage = UiSchema.TaggedEnum({Moment: {slot: Schema.Finite}, Sized: {height: Schema.Finite}})

// The moment chosen by a tap, as the calendar slot it lies in, and the pane's height; no moment chosen means the busiest.
export const BoardState = Component.define({
	message: BoardMessage,
	model: Schema.Struct({height: Schema.Finite, slot: Schema.UndefinedOr(Schema.Finite)}),
	name: 'DeslopBoard',
	props: Schema.Struct({first: Schema.Finite}),
	restore: false
}).make({
	init: () => ({height: 0, slot: undefined}),
	parts: (p, state) => ({
		...state,
		measure: p.part(el =>
			el.on('globalEvent', payload => {
				if (!Schema.is(Bounds)(payload)) return undefined
				return BoardMessage.Sized({height: payload.onGeometryChange.height})
			})
		),
		pick: p.part((el, event: string) =>
			el.on(event, payload => {
				// The slot a tap on the chart names.
				if (!Schema.is(SlotEvent)(payload)) return undefined
				return BoardMessage.Moment({slot: p.props.first + payload.slot})
			})
		)
	}),
	update: {
		// A second tap on the moment chosen goes back to the busiest.
		Moment: ($, message) =>
			$.evolve({
				slot: Boolean.match($.model.slot === message.slot, {
					onFalse: Function.constant(message.slot),
					onTrue: Function.constUndefined
				})
			}),
		Sized: ($, message) => {
			if (message.height === $.model.height) return $.model
			return $.evolve({height: message.height})
		}
	}
})
