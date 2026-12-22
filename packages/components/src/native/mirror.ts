import {Array} from 'effect'

import {packageView} from './swift-ui.ts'

import {momentLabel, ticksOf} from '#src/shared/board.ts'
import type {Axis} from '#src/shared/board.ts'
import type {MirrorTick, PlotPoint} from '#src/shared/slots.ts'

export type MirrorOptions = {
	// What VoiceOver names the chart, such as `Tokens`; its value is the slot's readout, which swiping up or down moves as a finger would.
	readonly label?: string | undefined
	// The slot that stays lit while no finger reads another, such as the one whose run is shown.
	readonly marked?: number | undefined
	// What a finger dragging across names for each slot, such as its time; the chart itself moves the rule and shows it.
	readonly readouts: readonly string[]
	readonly slots: number
	// What the bars span, such as the range: a new span starts with no slot marked.
	readonly span: string
	// Labels under chosen slots; none leaves the time axis out.
	readonly ticks: readonly MirrorTick[]
	// The bars, one slot apart, every stack in the order drawn up from the ground; `y` is a fraction of the height, `value` a time in milliseconds.
	readonly up: readonly PlotPoint[]
}

// The finger can inspect every slot; on a phone only alternate ticks fit under the plot, the newest kept.
export function boardAxis(board: Axis, span: string) {
	const ticks = ticksOf(board, span)
	return {
		readouts: Array.makeBy(board.moments.length, index => momentLabel(board, span, index)),
		slots: board.moments.length,
		span,
		ticks: Array.filter(ticks, (_tick, index) => (ticks.length - index) % 2 === 1)
	}
}

const chart = packageView<MirrorOptions>('MirrorChartView', {
	topScrub: (node, payload: unknown, host) => host.fire(node, 'scrub', payload)
})

// Stacked bars of how long things took, such as a route's runs. Every chart drawn with the same slots lines up with the others.
export function MirrorChart<M>(options: MirrorOptions) {
	return chart<M>()
		.prop('up', options.up)
		.prop('slots', options.slots)
		.prop('ticks', options.ticks)
		.prop('readouts', options.readouts)
		.prop('span', options.span)
		.prop('label', options.label ?? '')
		.prop('marked', options.marked ?? -1)
}
