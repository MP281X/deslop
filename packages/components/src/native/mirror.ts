import {Array, Option, Schema} from 'effect'

import {Modifier, SECONDARY} from './modifiers.ts'
import {packageView, system} from './swift-ui.ts'

import {momentLabel, ticksOf} from '#src/shared/board.ts'
import type {Axis} from '#src/shared/board.ts'
import type {MirrorTick, PlotPoint} from '#src/shared/slots.ts'

// What a chart's bars count, which its axis labels and VoiceOver name: things, as "20K", bytes, as "20 GB", or a `duration` given in milliseconds, as "15 s".
export type MirrorUnit = typeof MirrorUnit.Type
export const MirrorUnit = Schema.Literals(['bytes', 'count', 'duration', 'percent', 'usd'])

export type MirrorOptions = {
	readonly activity?: boolean
	// Each half's bars, one slot apart, every stack in the order drawn outward from the centre line; `y` is a fraction of the half's height.
	readonly down: readonly PlotPoint[]
	readonly history?: boolean
	// What VoiceOver names the chart, such as `Tokens`; its value is the slot's readout, which swiping up or down moves as a finger would.
	readonly label?: string | undefined
	readonly line?: boolean | undefined
	// The slot that stays lit while no finger reads another, such as the one whose run is shown.
	readonly marked?: number | undefined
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
	readonly verticalGuide?: boolean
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
		.prop('activity', options.activity ?? false)
		.prop('history', options.history ?? false)
		.prop('verticalGuide', options.verticalGuide ?? true)
		.prop('line', options.line ?? false)
		.prop('marked', options.marked ?? -1)
		.prop('unit', options.unit ?? 'count')
}

const TICK = [
	SECONDARY,
	Modifier.cases.font.make({textStyle: Option.some('caption2')}),
	Modifier.cases.monospacedDigit.make({}),
	Modifier.cases.lineLimit.make({limit: 1}),
	Modifier.cases.minimumScaleFactor.make({factor: 0.75})
]

export function historyTicks(ticks: readonly string[]) {
	return system
		.Stack<never>()
		.prop('spacing', 0)
		.children(
			...Array.flatMap(ticks, (tick, index) => [
				index > 0 && system.Spacer<never>().prop('minLength', 0),
				system.Text<never>().prop('text', tick).prop('modifiers', TICK)
			])
		)
}
