import {Predicate} from 'effect'

import {packageView} from './swift-ui.ts'

// A reading one slot from the next, `y` a fraction of the track's height.
export type TrendPoint = {readonly x: number; readonly y: number}

export type TrendOptions = {
	readonly color: string
	// Moments in slot units, such as restarts, drawn as dots on a hairline from `from`, where their reading starts, to `to`, now.
	readonly events?:
		| {readonly at: readonly number[]; readonly color: string; readonly from: number; readonly to: number}
		| undefined
	// The highest reading, dotted in its state's ink once it needs a look.
	readonly peak?: (TrendPoint & {readonly color: string}) | undefined
	readonly points?: readonly TrendPoint[] | undefined
	readonly slots: number
}

// Every prop is sent on every draw, so a track that loses its peak or its moments clears them: the peak as a list of at most one.
const track = packageView<{
	color: string
	eventColor: string
	events: readonly number[]
	from: number
	moments: boolean
	peakColor: string
	peaks: readonly TrendPoint[]
	points: readonly TrendPoint[]
	slots: number
	to: number
}>('TrendTrackView', {})

// One resource over the span as a line over its flat fill, or the moments something happened as dots: tracks with the same slots line up, so a spike reads straight down to the restart under it.
export function TrendTrack<M>(options: TrendOptions) {
	return track<M>()
		.prop('points', options.points ?? [])
		.prop('color', options.color)
		.prop('peaks', Predicate.isUndefined(options.peak) ? [] : [{x: options.peak.x, y: options.peak.y}])
		.prop('peakColor', options.peak?.color ?? options.color)
		.prop('moments', Predicate.isNotUndefined(options.events))
		.prop('events', options.events?.at ?? [])
		.prop('eventColor', options.events?.color ?? options.color)
		.prop('from', options.events?.from ?? -0.5)
		.prop('to', options.events?.to ?? options.slots - 0.5)
		.prop('slots', options.slots)
}
