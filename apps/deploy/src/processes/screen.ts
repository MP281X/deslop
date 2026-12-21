import {Array, DateTime, Function, HashSet, Number, Option, Order, Record, String, Struct, pipe} from 'effect'

import {axisPosition} from '@deslop/components/chart'
import {STATUS, percentOf} from '@deslop/components/format'

import {processList} from './shared.ts'

import {INSTANCE_TRACK_PREFIX, type InventoryItem, ProcessTrack} from '#inventory/contract.ts'
import type {AppHour} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'

const heaviest = pipe(
	Order.flip(Order.Number),
	Order.mapInput((role: ProcessTrack) => Option.getOrElse(role.cpu, Function.constant(0))),
	Order.combine(Order.mapInput(Order.flip(Order.Number), (role: ProcessTrack) => role.memory))
)

// What a process or service uses: its CPU share, then its memory, a dash for a reading it lacks.
export function usageLabel(cpu: Option.Option<number>, memory: Option.Option<number>) {
	return `${Option.match(cpu, {onNone: Function.constant('—'), onSome: percentOf})} · ${Option.match(memory, {onNone: Function.constant('—'), onSome: bytesLabel})}`
}

function roleRow(entry: {depth: number; row: ProcessTrack; title: string}, options: {stopped: boolean}) {
	return {
		depth: entry.depth,
		key: entry.row.key,
		label: entry.title,
		name: entry.row.label.name,
		stopped: options.stopped,
		value: options.stopped ? STATUS.stopped : usageLabel(entry.row.cpu, Option.some(entry.row.memory))
	}
}

// A service's processes by instance, heaviest first: the live readings, then each one that stopped in the last hour, which says so in place of a memory it no longer holds.
// Only a successful process scan can confirm that a previously observed instance is gone.
export function checkedSince(item: InventoryItem, last: DateTime.Utc) {
	return Option.exists(item.processesAt, time => DateTime.toEpochMillis(time) >= DateTime.toEpochMillis(last))
}

export function processRows(item: InventoryItem, now: DateTime.Utc, history: Option.Option<AppHour>) {
	const tracks = Option.match(history, {
		onNone: Array.empty<AppHour['processes'][number]>,
		onSome: found => found.processes
	})
	const known = Record.fromIterableBy(tracks, Struct.get('key'))
	const live = pipe(
		item.processes,
		Option.getOrElse(Array.empty),
		Array.map(row =>
			ProcessTrack.make(
				Struct.assign(row, {
					parentKey: Option.orElse(known[row.key]?.parentKey ?? Option.none<string>(), () => row.parentKey)
				})
			)
		)
	)
	const running = HashSet.fromIterable(Array.map(live, Struct.get('key')))
	// During rollout an executable summary can overlap its new instance tracks.
	const names = HashSet.fromIterable(Array.map(live, role => role.label.name))
	const stopped = pipe(
		tracks,
		Array.filter(
			track =>
				Option.isSome(item.processes) &&
				!HashSet.has(running, track.key) &&
				(String.startsWith(track.key, INSTANCE_TRACK_PREFIX) || !HashSet.has(names, track.label.name))
		),
		Array.flatMap(track =>
			pipe(
				track.samples,
				Array.findLast(sample => Number.between(axisPosition(sample.time, now), {maximum: 100, minimum: 0})),
				Option.filter(sample => checkedSince(item, sample.time)),
				Option.map(sample =>
					ProcessTrack.make({
						cpu: sample.cpu,
						key: track.key,
						label: track.label,
						memory: sample.memory,
						parentKey: track.parentKey
					})
				),
				Option.toArray
			)
		)
	)
	return Array.map(processList([...Array.sort(live, heaviest), ...Array.sort(stopped, heaviest)]), entry =>
		roleRow(entry, {stopped: !HashSet.has(running, entry.row.key)})
	)
}
