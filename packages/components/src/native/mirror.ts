import {Array, Option, Schema} from 'effect'

import {Modifier, SECONDARY} from './modifiers.ts'
import {NO_SEPARATOR, packageView, system} from './swift-ui.ts'

import {momentLabel, ticksOf} from '#src/shared/board.ts'
import type {Axis} from '#src/shared/board.ts'
import type {MirrorTick, PlotPoint} from '#src/shared/slots.ts'

// What a chart's bars count, which its axis labels and VoiceOver name: things, as "20K", or bytes, as "20 GB".
export type MirrorUnit = typeof MirrorUnit.Type
export const MirrorUnit = Schema.Literals(['bytes', 'count', 'percent', 'usd'])

export type MirrorOptions = {
	readonly activity?: boolean
	// Each half's bars, one slot apart, every stack in the order drawn outward from the centre line; `y` is a fraction of the half's height.
	readonly down: readonly PlotPoint[]
	readonly history?: boolean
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
		.prop('unit', options.unit ?? 'count')
}

const TICK = [
	SECONDARY,
	Modifier.cases.font.make({textStyle: Option.some('caption2')}),
	Modifier.cases.monospacedDigit.make({}),
	Modifier.cases.lineLimit.make({limit: 1}),
	Modifier.cases.minimumScaleFactor.make({factor: 0.75})
]

export function historyReference(midpoint: string, options: {readonly hidden?: boolean} = {}) {
	return system
		.Text<never>()
		.prop('text', midpoint)
		.prop('modifiers', [
			...TICK,
			...(options.hidden === true
				? [Modifier.cases.opacity.make({value: 0}), Modifier.cases.accessibilityHidden.make({hidden: true})]
				: []),
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.frame.make({alignment: Option.some('trailing'), minWidth: Option.some(28)})
		])
}

export function historyPlot(
	points: readonly PlotPoint[],
	slots: number,
	midpoint: string,
	options: {readonly verticalGuide?: boolean} = {}
) {
	return system
		.Stack<never>()
		.prop('spacing', 8)
		.prop('modifiers', [Modifier.cases.accessibilityHidden.make({hidden: true})])
		.children(
			MirrorChart<never>({
				down: [],
				history: true,
				readouts: [],
				slots,
				span: 'hour',
				ticks: [],
				up: points,
				...options
			}).prop('modifiers', [
				Modifier.cases.frame.make({height: Option.some(42)}),
				Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})
			]),
			historyReference(midpoint)
		)
}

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

// Reserve exactly the same trailing width as the labels in the rows, including at larger text sizes.
export function historyAxis(ticks: readonly string[], leading: number, midpoint: string) {
	return system
		.Stack<never>()
		.key('axis')
		.prop('spacing', 8)
		.prop('modifiers', [NO_SEPARATOR, Modifier.cases.padding.make({leading: Option.some(leading)})])
		.children(historyTicks(ticks), historyReference(midpoint, {hidden: true}))
}
