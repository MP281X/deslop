import {
	Array,
	DateTime,
	Duration,
	Filter,
	Function,
	HashSet,
	Number,
	Option,
	Predicate,
	Record,
	String,
	Struct,
	pipe
} from 'effect'

import {ItemId} from '#inventory/contract.ts'
import type {Snapshot} from '#inventory/contract.ts'
import {workloadName} from '#inventory/shared.ts'
import type {Disk, Point} from '#metrics/contract.ts'

// Failed is systemd's unexpected exit. A requested stop becomes inactive, and a recovering service is activating or running.
export function persistentStops(snapshot: Snapshot) {
	return Array.flatMap(snapshot.items, item => {
		if (item.kind !== 'service' || item.running || item.health !== 'error' || Option.contains(item.scheduled, true)) {
			return []
		}
		const source = Option.contains(item.scope, 'system') ? 'System services' : 'User services'
		if (!Array.some(snapshot.sources, row => row.name === source && Option.isNone(row.error))) return []
		const at = pipe(item.failure, Option.flatMap(Struct.get('at')), Option.getOrUndefined)
		if (Predicate.isUndefined(at) || pipe(at, DateTime.add({minutes: 5}), DateTime.isGreaterThan(snapshot.time))) {
			return []
		}
		return [{id: item.id, name: workloadName(item), stoppedAt: at}]
	})
}

export type Observation = {
	readonly at: DateTime.Utc
	readonly detail: string
	readonly item: ItemId
	readonly key: string
	readonly recovered: boolean
	readonly since: DateTime.Utc
}

function pressure(name: string, value: number, high: number, low: number, time: DateTime.Utc) {
	if (value < high && value > low) return []
	return [
		{
			at: time,
			detail: `${name} ${Number.round(value, 0)}%`,
			item: ItemId.make('machine'),
			key: `resource:${name}`,
			recovered: value <= low,
			since: time
		}
	] satisfies Observation[]
}

// A missing reading interrupts the threshold window and says nothing about recovery.
export function observations(
	previous: readonly Observation[],
	snapshot: Snapshot,
	resources: {
		readonly disks: readonly Disk[]
		readonly point: Option.Option<{cpu: Point['cpu']; memoryTotal: number; memoryUsed: number; time: DateTime.Utc}>
	}
) {
	const current: readonly Observation[] = [
		...Array.map(persistentStops(snapshot), stop => ({
			at: snapshot.time,
			detail: `${stop.name} down`,
			item: stop.id,
			key: stop.id,
			recovered: false,
			since: stop.stoppedAt
		})),
		...Array.flatMap(snapshot.items, service => {
			if (
				service.kind !== 'service' ||
				!service.active ||
				!service.running ||
				service.health !== 'quiet' ||
				Option.contains(service.scheduled, true)
			) {
				return []
			}
			const source = Option.contains(service.scope, 'system') ? 'System services' : 'User services'
			if (!Array.some(snapshot.sources, row => row.name === source && Option.isNone(row.error))) return []
			return [
				{
					at: snapshot.time,
					detail: `${workloadName(service)} running`,
					item: service.id,
					key: service.id,
					recovered: true,
					since: snapshot.time
				}
			]
		}),
		...Array.flatMap(Option.toArray(resources.point), point => [
			...Array.flatMap(Option.toArray(point.cpu), cpu => pressure('CPU', cpu, 90, 75, point.time)),
			...(point.memoryTotal <= 0
				? []
				: pressure('RAM', (point.memoryUsed * 100) / point.memoryTotal, 90, 80, point.time)),
			...Array.flatMap(resources.disks, disk =>
				disk.total <= 0 ? [] : pressure(`Disk ${disk.mount}`, (disk.used * 100) / disk.total, 95, 90, point.time)
			)
		])
	]
	const last = Record.fromIterableBy(previous, Struct.get('key'))
	return Array.map(current, reading => {
		const before = last[reading.key]
		if (
			Predicate.isUndefined(before) ||
			before.recovered !== reading.recovered ||
			(reading.item !== 'machine' && !reading.recovered)
		) {
			return reading
		}
		return before.at.pipe(DateTime.distance(reading.at), Duration.toSeconds, Number.between({maximum: 45, minimum: 0}))
			? {...reading, since: before.since}
			: reading
	})
}

// A requested stop or reset never sends a recovery, so a complete read of it closes the alert silently and rearms it.
export function settled(snapshot: Snapshot, open: readonly string[]) {
	return Array.filter(open, key =>
		pipe(
			Array.findFirst(['user', 'system'] as const, scope => String.startsWith(key, `${scope}:`)),
			Option.map(scope => (scope === 'system' ? 'System services' : 'User services')),
			Option.filter(name => Array.some(snapshot.sources, row => row.name === name && Option.isNone(row.error))),
			Option.map(() => Array.findFirst(snapshot.items, item => item.kind === 'service' && item.id === key)),
			Option.exists(
				Option.match({onNone: Function.constTrue, onSome: item => !item.running && item.health !== 'error'})
			)
		)
	)
}

// Only a device that received the opening alert can receive a quiet recovery.
export function changes(readings: readonly Observation[], open: readonly string[]) {
	const received = HashSet.fromIterable(open)
	return Array.filter(
		readings,
		reading =>
			HashSet.has(received, reading.key) === reading.recovered &&
			Duration.toMinutes(DateTime.distance(reading.since, reading.at)) >= (reading.recovered ? 2 : 5)
	)
}

export function notification(events: Array.NonEmptyReadonlyArray<Observation>) {
	const [problems, recoveries] = Array.partition(
		events,
		Filter.fromPredicate(event => !event.recovered)
	)
	const ordered = [...problems, ...recoveries]
	const extra = ordered.length - 4
	const lines = pipe(
		ordered,
		Array.take(4),
		Array.map(event => `${event.recovered ? 'Recovered · ' : ''}${String.slice(event.detail, 0, 72)}`)
	)
	return {
		aps: {
			alert: {
				body: Array.join(extra > 0 ? [...lines, `+${extra} more`] : lines, '\n'),
				title: Array.isArrayEmpty(problems) ? 'Recovered' : 'Sustained for 5 minutes'
			},
			...(Array.isArrayEmpty(problems) ? {} : {sound: 'default'}),
			'thread-id': 'deploy'
		},
		body: {item: problems[0]?.item ?? events[0].item}
	}
}
