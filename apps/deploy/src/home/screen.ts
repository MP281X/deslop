import {Array, DateTime, HashSet, Number, Option, Order, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {countOf, rangeLabel} from '@deslop/components/format'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {HOUR} from '#reads'

import type {AppId, InventoryItem, ProcessLabel, ProcessTrack} from '#inventory/contract.ts'
import {INSTANCE_TRACK_PREFIX} from '#inventory/contract.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import type {Board} from '#machine/screen.ts'
import {HIGH_LOAD, NEARLY_FULL, cpuAt, memoryAt, fixedLinePoints} from '#machine/screen.ts'
import {AppHour, ProcessUsage, ProcessHistory} from '#metrics/contract.ts'
import type {AppRead} from '#metrics/screen.ts'
import {checkedSince} from '#processes/screen.ts'
import {processList} from '#processes/shared.ts'

export const LABEL = {cpu: 'CPU', memory: 'RAM', storage: 'Disk'} as const

export type Metric = typeof Metric.Type
export const Metric = Schema.Literals(['cpu', 'memory'])
export type TimelineMetric = typeof TimelineMetric.Type
export const TimelineMetric = Schema.Literals(['cpu', 'memory', 'storage'])
export type Series = readonly Option.Option<number>[]

export class Sort extends Schema.Class<Sort, {readonly brand: unique symbol}>('deploy/Sort')({
	ascending: Schema.Boolean,
	metric: Metric
}) {}

export function peak(points: Series) {
	return Array.reduce(points, 0, (top, point) =>
		Option.match(point, {onNone: () => top, onSome: value => Number.max(top, value)})
	)
}

export function peakSlot(points: Series, capacity: number) {
	if (capacity <= 0) return Option.none<{readonly fraction: number; readonly index: number; readonly value: number}>()
	const value = peak(points)
	if (value <= 0) return Option.none<{readonly fraction: number; readonly index: number; readonly value: number}>()
	return pipe(
		points,
		Array.findFirstIndex(Option.contains(value)),
		Option.map(index => ({fraction: Number.clamp(value / capacity, {maximum: 1, minimum: 0}), index, value}))
	)
}

export function peakTone(fraction: number) {
	if (fraction >= NEARLY_FULL) return 'error' as const
	if (fraction >= HIGH_LOAD) return 'warning' as const
	return undefined
}

export function timeline(board: Board, id: Option.Option<AppId>) {
	return {cpu: Array.map(board.moments, m => cpuAt(m, id)), memory: Array.map(board.moments, m => memoryAt(m, id))}
}

// Deploy files readings by the end of each slot. The hour starts one slot before the first end.
export function capacityAxis(board: Board) {
	return Array.map([0, SLOTS / 2, SLOTS], offset => momentLabel(board, HOUR, Number.decrement(offset)))
}

export const CAPACITY_MIDPOINT = '50'

// A retained hour ends at the recorded time, not necessarily now.
export function trackAxis(board: Board, state: {readonly stale: boolean}) {
	return state.stale
		? [momentLabel(board, HOUR, -1), momentLabel(board, HOUR, Number.decrement(SLOTS))]
		: [`−${rangeLabel('1h')}`, 'Now']
}

export function capacityBands(
	board: Board,
	machine: {readonly diskTotal: number; readonly memoryTotal: number},
	id: Option.Option<AppId>
) {
	const totals = timeline(board, id)
	return [
		{capacity: 100, metric: 'cpu', note: LABEL.cpu, points: totals.cpu},
		{capacity: machine.memoryTotal, metric: 'memory', note: LABEL.memory, points: totals.memory},
		...(Option.isSome(id)
			? []
			: [
					{
						capacity: machine.diskTotal,
						metric: 'storage',
						note: 'Disk used',
						points: Array.map(board.moments, moment => Option.flatMap(moment, Struct.get('storage')))
					} as const
				])
	] as const
}
export type CapacityBand = ReturnType<typeof capacityBands>[number]

export function hasReadings(bands: readonly CapacityBand[]) {
	return Array.some(bands, band => band.capacity > 0 && Array.some(band.points, Option.isSome))
}

// Keep measured idle minutes visible. High readings carry a coloured cap without tinting the rest of the hour.
export function capacityPoints(
	band: CapacityBand,
	palette: {readonly error: string; readonly progress: string; readonly warning: string}
) {
	return Array.flatMap(fixedLinePoints(band.points, palette.progress, band.capacity), point => {
		const tone = peakTone(point.y)
		if (Predicate.isUndefined(tone)) return [{...point, y: Number.max(1 / 42, point.y)}]
		return [
			{...point, y: point.y - 0.1},
			{color: palette[tone], x: point.x, y: 0.1}
		]
	})
}

// Keep brief spikes, even in a minute with just one observation. Missing processes leave a gap.
export function processPeaks(board: Board, track: Pick<ProcessHistory, 'samples'>) {
	const cpu = Array.makeBy(SLOTS, () => Option.none<number>())
	const memory = Array.makeBy(SLOTS, () => Option.none<number>())
	const end = DateTime.toEpochMillis(board.time)
	for (const sample of track.samples) {
		const time = DateTime.toEpochMillis(sample.time)
		if (time > end - board.slot * SLOTS && time <= end) {
			const i = Number.max(0, Math.ceil(time / board.slot) - board.first)
			Option.map(sample.cpu, value => {
				cpu[i] = Option.some(Number.max(Option.getOrUndefined(cpu[i] ?? Option.none()) ?? 0, value))
			})
			memory[i] = Option.some(Number.max(Option.getOrUndefined(memory[i] ?? Option.none()) ?? 0, sample.memory))
		}
	}
	return {cpu, memory}
}

export function ranked<A extends Record<Metric, Series>>(
	rows: readonly A[],
	sort: {readonly ascending: boolean; readonly metric: Metric}
) {
	return pipe(
		rows,
		Array.map(row => ({maximum: peak(row[sort.metric]), row})),
		Array.sortWith(Struct.get('maximum'), sort.ascending ? Number.Order : Order.flip(Number.Order)),
		Array.map(Struct.get('row'))
	)
}

// Descending peak, then ascending peak, then back to default order.
export function nextSort(current: Option.Option<Sort>, metric: Metric) {
	return Option.match(current, {
		onNone: () => Option.some(Sort.make({ascending: false, metric})),
		onSome: found => {
			if (found.metric !== metric) return Option.some(Sort.make({ascending: false, metric}))
			if (!found.ascending) return Option.some(Sort.make({ascending: true, metric}))
			return Option.none<Sort>()
		}
	})
}

export function toggleRoot(expanded: readonly string[], id: string) {
	return Array.contains(expanded, id) ? Array.filter(expanded, existing => existing !== id) : [...expanded, id]
}

export type ProcessRowSeries = {
	readonly cpu: Series
	readonly key: string
	readonly label: ProcessLabel
	readonly memory: Series
	readonly parentKey: Option.Option<string>
	readonly stopped: boolean
}

// Inventory can lead history by a scan. Keep new children visible while their first sample arrives.
// During a rollout an older executable summary can overlap several newer instance tracks.
function appProcesses(
	board: Board,
	item: InventoryItem,
	read: Option.Option<AppRead>,
	options: {readonly collapsed: boolean}
) {
	const hour = pipe(
		read,
		Option.filter(found => !isSavedRead(found)),
		Option.flatMap(AsyncResult.value)
	)
	const failed = Option.exists(read, found => AsyncResult.isFailure(found) && !found.waiting && !isSavedRead(found))
	const error = failed || Option.exists(hour, found => Option.isSome(found.processError))
	const pending = Option.isSome(historyApp(item)) && Option.isNone(hour) && !failed
	// Skip minute projections when inventory alone establishes that the row opens.
	if (options.collapsed && Option.exists(item.processes, Array.isReadonlyArrayNonEmpty)) {
		return {error, pending, rows: Array.empty<ProcessRowSeries>()}
	}
	const tracks = Option.match(hour, {onNone: Array.empty<ProcessHistory>, onSome: Struct.get('processes')})
	const live = Option.getOrElse(item.processes, Array.empty)
	const current = Record.fromIterableBy(live, Struct.get('key'))
	const known = Record.fromIterableBy(tracks, Struct.get('key'))
	const names = pipe(
		[...tracks, ...live],
		Array.filter(row => String.startsWith(row.key, INSTANCE_TRACK_PREFIX)),
		Array.map(row => row.label.name),
		HashSet.fromIterable
	)
	return {
		error,
		pending,
		rows: pipe(
			[...tracks, ...Array.filter(live, row => !Record.has(known, row.key))],
			Array.filter(row => String.startsWith(row.key, INSTANCE_TRACK_PREFIX) || !HashSet.has(names, row.label.name)),
			Array.map(row => {
				const measured = current[row.key]
				const track = known[row.key]
				const last = Array.last(track?.samples ?? [])
				const stopped =
					Predicate.isUndefined(measured) &&
					Option.isSome(item.processes) &&
					Option.exists(last, sample => checkedSince(item, sample.time))
				return {
					...processPeaks(board, {
						samples:
							track?.samples ??
							(Predicate.isUndefined(measured)
								? []
								: Option.toArray(
										Option.map(item.processesAt, time =>
											ProcessUsage.make({cpu: measured.cpu, memory: measured.memory, time})
										)
									))
					}),
					key: row.key,
					label: measured?.label ?? row.label,
					parentKey: Option.orElse(row.parentKey, () => measured?.parentKey ?? Option.none<string>()),
					stopped
				} satisfies ProcessRowSeries
			})
		)
	}
}

// An app opens the entire forest. In its detail only a top-level process can open a branch.
export function subtree(
	board: Board,
	item: InventoryItem,
	state: {
		readonly expanded: readonly string[]
		readonly sort: Option.Option<Sort>
		readonly track: (id: AppId) => Option.Option<AppRead>
	},
	options: {readonly detail?: boolean} = {}
) {
	const id = itemOwner(item)
	const detail = options.detail === true
	const collapsed = !detail && !Array.contains(state.expanded, id)
	const proc = appProcesses(board, item, state.track(id), {collapsed})
	const visible = Array.filter(proc.rows, row => !row.stopped || Array.some(row.memory, Option.isSome))
	const hasChildren =
		Array.isReadonlyArrayNonEmpty(visible) ||
		(collapsed && Option.exists(item.processes, Array.isReadonlyArrayNonEmpty))
	const expanded = hasChildren && !collapsed
	const entries = expanded
		? processList(Option.match(state.sort, {onNone: () => visible, onSome: sort => ranked(visible, sort)}))
		: []
	const [, branches] = Array.mapAccum(entries, false, (shown, entry, index) => {
		const root = entry.depth === 0
		const key =
			detail && root && (entries[Number.increment(index)]?.depth ?? 0) > 0
				? Option.some(`${id}:${entry.row.key}`)
				: Option.none<string>()
		const open = root ? Option.exists(key, target => Array.contains(state.expanded, target)) : shown
		return [
			open,
			Option.liftPredicate(
				{...entry, depth: detail ? entry.depth : Number.increment(entry.depth), expanded: root && open, toggle: key},
				() => !detail || root || open
			)
		]
	})
	return {
		action: expanded ? 'Collapse' : 'Expand',
		error: proc.error,
		expanded,
		hasChildren,
		id,
		pending: proc.pending,
		rows: Array.getSomes(branches)
	}
}

export function sortLabel(sorted: Option.Option<Sort>, metric: Metric) {
	const label = LABEL[metric]
	if (Option.isNone(sorted)) return `Sort by peak ${label}, descending`
	return Option.exists(sorted, Struct.get('ascending')) ? `Clear ${label} sort` : `Sort by peak ${label}, ascending`
}

// Containers and other visible services outside the sampler have inventory readings only.
// Keep those observations in this screen for one hour. Never backfill the time before it opened.
export function inventoryHistory(item: InventoryItem, previous: Option.Option<AppRead>) {
	const time = Option.getOrUndefined(item.processesAt)
	const live = Option.getOrUndefined(item.processes)
	if (Predicate.isUndefined(time) || Predicate.isUndefined(live)) return previous
	const last = Option.flatMap(previous, AsyncResult.value)
	if (Option.exists(last, hour => DateTime.isGreaterThanOrEqualTo(hour.time, time))) return previous
	const after = DateTime.subtract(time, {hours: 1})
	const known = pipe(last, Option.map(Struct.get('processes')), Option.getOrElse(Array.empty<ProcessHistory>))
	const current = Record.fromIterableBy(live, Struct.get('key'))
	const tracks = Record.fromIterableBy(known, Struct.get('key'))
	const processes = Array.flatMap(
		[...known, ...Array.filter(live, row => !Record.has(tracks, row.key))],
		(row: ProcessTrack | ProcessHistory) => {
			const scan = current[row.key]
			const retained = Array.filter(tracks[row.key]?.samples ?? [], sample =>
				DateTime.isGreaterThan(sample.time, after)
			)
			const samples = Predicate.isUndefined(scan)
				? retained
				: Array.append(retained, ProcessUsage.make({cpu: scan.cpu, memory: scan.memory, time}))
			if (Array.isReadonlyArrayEmpty(samples)) return []
			return [
				ProcessHistory.make({
					key: row.key,
					label: scan?.label ?? row.label,
					parentKey: Option.orElse(row.parentKey, () => scan?.parentKey ?? Option.none<string>()),
					samples
				})
			]
		}
	)
	if (Array.isReadonlyArrayEmpty(processes)) return Option.none<AppRead>()
	return Option.some(
		AsyncResult.success(
			AppHour.make({
				processError: Option.none(),
				processes,
				restartError: Option.none(),
				restartPending: false,
				restarts: [],
				time
			})
		)
	)
}

// A workload's restarts in the last hour, as its row says them on the web and the iPhone.
export function restartsLine(count: number) {
	return count <= 0 ? undefined : `${countOf(count, 'restart', 'restarts')} in ${rangeLabel('1h')}`
}

// Whether a row says its state in words: when it isn't running as it should, and always for a job, a listener or another page's item, which have no meters to show instead.
export function saysState(app: {
	readonly item: {readonly kind: string}
	readonly job: boolean
	readonly page: string
	readonly status: {readonly tone: string}
}) {
	return app.status.tone !== 'healthy' || app.job || app.page !== 'apps' || app.item.kind === 'port'
}
