import {Array, MutableHashSet, Number} from 'effect'

export type MirrorBar = {
	readonly color: string
	// The count the bar stands for, which the iPhone's count scale reads.
	readonly value: number
	readonly x: number
	readonly y: number
}
export type MirrorTick = {readonly label: string; readonly x: number}

// One half of a mirrored chart as spans of its height, 0 at the centre line to 1: a slot's bars stack outward in the order given.
export function mirrorSpans(slots: readonly MirrorBar[]) {
	return Array.mapAccum(slots, {top: 0, x: -1}, (state, bar) => {
		const from = bar.x === state.x ? state.top : 0
		const to = Number.min(1, from + bar.y)
		return [
			{top: to, x: bar.x},
			{color: bar.color, from, to, x: bar.x}
		] as const
	})[1]
}

// A range with fewer than three slots that carry a bar draws no chart, on either platform.
export function drawsChart(halves: {readonly down: readonly MirrorBar[]; readonly up: readonly MirrorBar[]}) {
	const slots = MutableHashSet.empty<number>()
	function enough(bar: MirrorBar) {
		if (bar.y > 0) MutableHashSet.add(slots, bar.x)
		return MutableHashSet.size(slots) >= 3
	}
	return Array.some(halves.up, enough) || Array.some(halves.down, enough)
}
