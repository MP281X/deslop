import {Array, DateTime, Function, MutableHashMap, Number, Option, Schema, Struct, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import type {State} from '@deslop/components/tokens'

import type {AppId} from '#inventory/contract.ts'
import type {Board} from '#machine/screen.ts'
import {cpuAt, memoryAt, slotNumber} from '#machine/screen.ts'

export type Metric = typeof Metric.Type
export const Metric = Schema.Literals(['cpu', 'memory'])
export type TimelineMetric = typeof TimelineMetric.Type
export const TimelineMetric = Schema.Literals(['cpu', 'memory', 'storage'])
export type Series = readonly Option.Option<number>[]

// Each board's series per app, kept while the board is the one drawn, so a redraw that changed no reading hands every row the same series and its spark isn't built again.
const timelines = new WeakMap<Board, MutableHashMap.MutableHashMap<string, ReturnType<typeof timelineOf>>>()

function timelineOf(board: Board, id: Option.Option<AppId>) {
	return {cpu: Array.map(board.moments, m => cpuAt(m, id)), memory: Array.map(board.moments, m => memoryAt(m, id))}
}

export function timeline(board: Board, id: Option.Option<AppId>) {
	const kept = timelines.get(board) ?? MutableHashMap.empty()
	timelines.set(board, kept)
	const key = Option.getOrElse(id, Function.constant(''))
	return pipe(
		kept,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			const made = timelineOf(board, id)
			MutableHashMap.set(kept, key, made)
			return made
		})
	)
}

// The slot a moment falls in, before 0 where the board doesn't reach back to it; one after its newest reading is that one's.
export function slotOf(board: Board, time: DateTime.Utc) {
	return Number.min(slotNumber(board.slot, DateTime.toEpochMillis(time)) - board.first, Number.decrement(SLOTS))
}

// Rows that need a look: failures, then warnings and repeated restarts. A lone restart, such as an update, needs none.
export function lookRank(app: {readonly restarts: number; readonly status: {readonly tone: State}}) {
	if (app.status.tone === 'error') return 0
	if (app.status.tone === 'warning' || app.restarts > 1) return 1
	return 2
}

// A state worth its ink in a row's line: a failure or a warning.
export type Alarm = typeof Alarm.Type
export const Alarm = Schema.Literals(['error', 'warning'])

// The machine's disk use over the board.
export function storageSeries(board: Board) {
	return Array.map(board.moments, moment => Option.flatMap(moment, Struct.get('storage')))
}
