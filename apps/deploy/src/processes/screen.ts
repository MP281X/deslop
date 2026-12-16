import {Array, DateTime, Function, HashSet, Number, Option, Order, String, Struct, pipe} from 'effect'

import {axisPosition} from '@deslop/components/chart'
import {percentOf} from '@deslop/components/format'

import {INSTANCE_TRACK_PREFIX, type InventoryItem, type ProcessLabel} from '#inventory/contract.ts'
import type {AppHour, ProcessDays} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {processAverage, processTrackUsage} from '#metrics/shared.ts'

type Role = {
	readonly cpu: Option.Option<number>
	readonly key: string
	readonly label: ProcessLabel
	readonly memory: number
}

const heaviest = pipe(
	Order.flip(Order.Number),
	Order.mapInput((role: Role) => Option.getOrElse(role.cpu, Function.constant(0))),
	Order.combine(Order.mapInput(Order.flip(Order.Number), (role: Role) => role.memory))
)

function roleRow(role: Role, options: {readonly stopped: boolean}) {
	return {
		key: role.key,
		label: pipe([role.label.name, role.label.detail], Array.filter(String.isNonEmpty), Array.join(' ')),
		stopped: options.stopped,
		value: options.stopped
			? 'Stopped'
			: `${Option.match(role.cpu, {onNone: Function.constant('—'), onSome: percentOf})} · ${bytesLabel(role.memory)}`
	}
}

// The part of the hour a chart's picked slot stands for: readings after `start`, up to and including `end`.
export type Span = {readonly end: DateTime.Utc; readonly start: DateTime.Utc}

export function processRowsAt(history: ProcessDays, slot: number) {
	return pipe(
		history.slots,
		Array.findFirst(entry => entry[0] === slot),
		Option.match({onNone: Array.empty<Role>, onSome: entry => entry[1]}),
		Array.sort(heaviest),
		Array.map(role => roleRow(role, {stopped: false}))
	)
}

// A service's processes by instance over one span of the hour, heaviest first: each one's mean over the span's readings of the service. A reading that didn't hold an executable counts it as using nothing then, as an app missing from a measured sample does; one whose CPU wasn't read yet counts for memory alone. Executables the span never read are absent.
export function processRowsBetween(history: AppHour, span: Span) {
	const tracks = Array.map(history.processes, track => ({
		samples: Array.filter(
			track.samples,
			sample => DateTime.isGreaterThan(sample.time, span.start) && DateTime.isLessThanOrEqualTo(sample.time, span.end)
		),
		track
	}))
	const readings = pipe(
		tracks,
		Array.flatMap(entry => Array.map(entry.samples, sample => DateTime.toEpochMillis(sample.time))),
		Array.dedupe
	).length
	return pipe(
		tracks,
		Array.filter(entry => Array.isReadonlyArrayNonEmpty(entry.samples)),
		Array.map(entry => {
			const cpu = Array.getSomes(Array.map(entry.samples, Struct.get('cpu')))
			return {
				...processAverage({
					cpu: Number.sumAll(cpu),
					memory: Number.sumAll(Array.map(entry.samples, Struct.get('memory'))),
					readings,
					unread: entry.samples.length - cpu.length
				}),
				key: entry.track.key,
				label: entry.track.label
			} satisfies Role
		}),
		Array.sort(heaviest),
		Array.map(role => roleRow(role, {stopped: false}))
	)
}

// A service's processes by instance, heaviest first: the live readings, then each one that stopped in the last hour, which says so in place of a memory it no longer holds.
export function processRows(item: InventoryItem, now: DateTime.Utc, history: Option.Option<AppHour>) {
	const live = processTrackUsage(Option.getOrElse(item.processes, Array.empty))
	const running = HashSet.fromIterable(Array.map(live, Struct.get('key')))
	// During rollout an executable summary can overlap its new instance tracks.
	const names = HashSet.fromIterable(Array.map(live, role => role.label.name))
	const stopped = pipe(
		Option.match(history, {onNone: Array.empty<AppHour['processes'][number]>, onSome: found => found.processes}),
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
				Option.map(sample => ({cpu: sample.cpu, key: track.key, label: track.label, memory: sample.memory})),
				Option.toArray
			)
		)
	)
	return [
		...pipe(
			live,
			Array.sort(heaviest),
			Array.map(role => roleRow(role, {stopped: false}))
		),
		...pipe(
			stopped,
			Array.sort(heaviest),
			Array.map(role => roleRow(role, {stopped: true}))
		)
	]
}
