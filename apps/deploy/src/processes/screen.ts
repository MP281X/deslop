import type {DateTime} from 'effect'
import {Array, HashSet, Number, Option, Order, String, pipe} from 'effect'

import {axisPosition} from '@deslop/components/chart'

import type {InventoryItem, ProcessLabel} from '#inventory/contract.ts'
import type {AppHour} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {processTrackUsage} from '#metrics/shared.ts'

type Role = {readonly key: string; readonly label: ProcessLabel; readonly memory: number}

const STOPPED = 'Stopped'

const heaviest = Order.mapInput(Order.flip(Order.Number), (role: Role) => role.memory)

// A service's processes by executable, heaviest first: what each one's live instances hold together, then each one that stopped in the last hour, which says so in place of a memory it no longer holds.
export function processRows(item: InventoryItem, now: DateTime.Utc, history: Option.Option<AppHour>) {
	const live = processTrackUsage(Option.getOrElse(item.processes, Array.empty))
	const running = HashSet.fromIterable(Array.map(live, role => role.key))
	const stopped = pipe(
		Option.match(history, {onNone: Array.empty<AppHour['processes'][number]>, onSome: found => found.processes}),
		Array.filter(track => !HashSet.has(running, track.key)),
		Array.flatMap(track =>
			pipe(
				track.samples,
				Array.findLast(sample => Number.between(axisPosition(sample.time, now), {maximum: 100, minimum: 0})),
				Option.map(sample => ({key: track.key, label: track.label, memory: sample.memory})),
				Option.toArray
			)
		)
	)
	return Array.map(
		[
			...pipe(
				live,
				Array.sort(heaviest),
				Array.map(role => ({role, stopped: false}))
			),
			...pipe(
				stopped,
				Array.sort(heaviest),
				Array.map(role => ({role, stopped: true}))
			)
		],
		entry => ({
			key: entry.role.key,
			label: pipe([entry.role.label.name, entry.role.label.detail], Array.filter(String.isNonEmpty), Array.join(' ')),
			stopped: entry.stopped,
			value: entry.stopped ? STOPPED : bytesLabel(entry.role.memory)
		})
	)
}
