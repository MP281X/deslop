import {Array, Equal, Option, Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'

import {packageView} from './swift-ui.ts'

import {momentLabel, ticksOf} from '#src/shared/board.ts'
import type {Axis} from '#src/shared/board.ts'
import type {MirrorBar, MirrorTick} from '#src/shared/slots.ts'

// What a chart's bars count, which its axis labels and VoiceOver name: things, as "20K", or bytes, as "20 GB".
export type MirrorUnit = typeof MirrorUnit.Type
export const MirrorUnit = Schema.Literals(['bytes', 'count', 'percent', 'usd'])

// Lines sharing a scale pass only the normalized height. Raw values ask Swift Charts to fit a count axis to this chart alone.
export type PlotPoint = MirrorBar | Omit<MirrorBar, 'value'>

export type MirrorOptions = {
	// Each half's bars, one slot apart, every stack in the order drawn outward from the centre line; `y` is a fraction of the half's height.
	readonly down: readonly PlotPoint[]
	// What VoiceOver names the chart, such as `Tokens`; its value is the slot's readout, which swiping up or down moves as a finger would.
	readonly label?: string | undefined
	readonly line?: boolean | undefined
	// What a finger dragging across names for each slot, such as its time; the chart itself moves the rule and shows it.
	readonly readouts: readonly string[]
	readonly slots: number
	// What the bars span, such as the range: a new span starts with no slot marked.
	readonly span: string
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	// Things by default.
	readonly unit?: MirrorUnit | undefined
	readonly up: readonly PlotPoint[]
}

// The finger can inspect every slot; on a phone only alternate ticks fit under the plot.
export function boardAxis(board: Axis, span: string) {
	return {
		readouts: Array.makeBy(board.moments.length, index => momentLabel(board, span, index)),
		slots: board.moments.length,
		span,
		ticks: Array.filter(ticksOf(board, span), (_tick, index) => index % 2 === 0)
	}
}

const chart = packageView<MirrorOptions>('MirrorChartView', {
	topScrub: (node, payload: unknown, host) => host.fire(node, 'scrub', payload)
})

// Two stacked bar charts back to back, such as CPU above and memory below one centre line. Every chart drawn with the same slots lines up with the others.
export function MirrorChart<M>(options: MirrorOptions) {
	return chart<M>()
		.prop('up', options.up)
		.prop('down', options.down)
		.prop('slots', options.slots)
		.prop('ticks', options.ticks)
		.prop('readouts', options.readouts)
		.prop('span', options.span)
		.prop('label', options.label ?? '')
		.prop('line', options.line ?? false)
		.prop('unit', options.unit ?? 'count')
}

export type BoardMessage = typeof BoardMessage.Type
export const BoardMessage = UiSchema.TaggedEnum({Scrubbed: {slot: Schema.OptionFromUndefinedOr(Schema.Finite)}})

// Use absolute slots to keep the selection as new readings arrive. A change of range clears it without remounting the list.
export const BoardState = Component.define({
	message: BoardMessage,
	model: Schema.Struct({slot: Schema.OptionFromUndefinedOr(Schema.Finite)}),
	name: 'DeslopBoard',
	props: Schema.Struct({first: Schema.Finite, span: Schema.String}),
	restore: false
}).make({
	init: () => ({slot: Option.none()}),
	onPropsChange: (props, previous) =>
		props.span === previous.span ? undefined : BoardMessage.Scrubbed({slot: Option.none()}),
	parts: (p, state) => ({
		pick: p.part(el =>
			el.on('scrub', payload => {
				// The slot a finger dragging across is on, -1 once it lifts.
				if (!Schema.is(Schema.Struct({scrub: Schema.Int}))(payload)) return undefined
				return BoardMessage.Scrubbed({
					slot: payload.scrub < 0 ? Option.none() : Option.some(p.props.first + payload.scrub)
				})
			})
		),
		slot: state.slot
	}),
	update: {
		Scrubbed: ($, message) => {
			if (Equal.equals(message.slot, $.model.slot)) return $.model
			return $.evolve({slot: message.slot})
		}
	}
})
