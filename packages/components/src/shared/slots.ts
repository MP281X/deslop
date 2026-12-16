import {Array, Number, Tuple} from 'effect'

export type MirrorBar = {
	readonly color: string
	// The count the bar stands for, which the iPhone's count scale reads.
	readonly value: number
	readonly x: number
	readonly y: number
}
export type PlotPoint = MirrorBar | Omit<MirrorBar, 'value'>

export type MirrorTick = {readonly label: string; readonly x: number}

// One half of a mirrored chart as spans of its height, 0 at the centre line to 1: a slot's bars stack outward in the order given.
export function mirrorSpans(slots: readonly PlotPoint[]) {
	return Array.mapAccum(slots, {top: 0, x: -1}, (state, bar) => {
		const from = bar.x === state.x ? state.top : 0
		const to = Number.min(1, from + bar.y)
		return Tuple.make({top: to, x: bar.x}, {color: bar.color, from, to, x: bar.x})
	})[1]
}

// Empty and sparse ranges retain their axes and the same plot area as dense ranges.
export function drawsChart(chart: {readonly slots: number}) {
	return chart.slots > 0
}
