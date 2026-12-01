import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Filter,
	Function,
	MutableHashMap,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {axisPosition} from '@deslop/components/chart'
import type {Reading} from '@deslop/components/chart'
import {readState} from '@deslop/runtime/client/shell'
import {clockOf, countOf, fractionOf, percentOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployReadFailure, rangeOf} from '#reads'
import type {DeployRoute} from '#reads'

import {AppHour, MachineHistory} from './contract.ts'
import type {AppSample, BandId, Sample} from './contract.ts'
import {chartWindow, processKey, processTrackUsage, roundedPercent} from './shared.ts'

import {AppId} from '#inventory/contract.ts'
import type {InventoryItem, ProcessLabel, Snapshot} from '#inventory/contract.ts'
import {itemOwner, processTree} from '#inventory/shared.ts'
import type {ProcessNode} from '#inventory/shared.ts'

const MetricsRead = AsyncResult.Schema({error: DeployReadFailure, success: MachineHistory})
const AppRead = AsyncResult.Schema({error: DeployReadFailure, success: AppHour})
export type MetricsRead = typeof MetricsRead.Type
export type AppRead = typeof AppRead.Type

// This part of the screen's model and the messages that fill it.
export const metricsFields = {appHistory: AppRead, metrics: MetricsRead}
export const metricsMessages = {
	AppHistory: {id: AppId, result: AppRead},
	Metrics: {range: TimeFrame, result: MetricsRead}
}

export function metricsOnRoute(model: {metrics: MetricsRead; route: DeployRoute}, route: DeployRoute) {
	if (rangeOf(model.route) === rangeOf(route)) return model.metrics
	return AsyncResult.initial()
}

const sampleApps = new WeakMap<Sample, Option.Option<Record<AppId, AppSample>>>()

function appsOf(sample: Sample) {
	const fresh = sampleApps.get(sample)
	if (fresh !== undefined) return fresh
	const apps = Option.map(
		sample.apps,
		Record.fromIterableBy(app => app.id)
	)
	sampleApps.set(sample, apps)
	return apps
}

// Rollups don't locate their gaps; never paint the whole interval when only a fraction was measured.
function sampleSpan(samples: readonly Sample[], sample: Sample, index: number, coverage: Duration.Duration) {
	const start = DateTime.toEpochMillis(sample.since)
	const before = pipe(
		samples,
		Array.get(index - 1),
		Option.match({onNone: () => start - 1000, onSome: previous => DateTime.toEpochMillis(previous.time)})
	)
	const joined = Boolean.match(start - before < 1500, {onFalse: () => start - 1000, onTrue: Function.constant(before)})
	const measured = DateTime.toEpochMillis(sample.time) - Duration.toMillis(coverage)
	const from = Boolean.match(measured > joined + 500, {
		onFalse: Function.constant(joined),
		onTrue: Function.constant(measured)
	})
	return {from: DateTime.makeUnsafe(from), time: sample.time}
}

function readingsOf(samples: readonly Sample[]) {
	return Array.map(
		samples,
		(sample, index) =>
			({...sampleSpan(samples, sample, index, sample.cpuCoverage), value: sample.cpu}) satisfies Reading
	)
}

type ChartReadings = {
	readonly machine: readonly Reading[]
	readonly apps: MutableHashMap.MutableHashMap<AppId, readonly Reading[]>
}
const charts = new WeakMap<MachineHistory, ChartReadings>()

function chartReadings(history: MachineHistory) {
	const saved = charts.get(history)
	if (saved !== undefined) return saved
	const chart = {apps: MutableHashMap.empty<AppId, readonly Reading[]>(), machine: readingsOf(history.samples)}
	charts.set(history, chart)
	return chart
}

export function appReadings(item: InventoryItem, history?: MachineHistory) {
	if (history === undefined) return []
	const owner = itemOwner(item)
	const chart = chartReadings(history)
	return pipe(
		chart.apps,
		MutableHashMap.get(owner),
		Option.getOrElse(() => {
			const value = Array.map(history.samples, (sample, index) => {
				const apps = appsOf(sample)
				const app = Option.flatMap(apps, Record.get(owner))
				const coverage = Option.match(app, {
					onNone: () => sample.appsCoverage,
					onSome: found => Option.getOrElse(found.cpuCoverage, () => Duration.seconds(1))
				})
				const cpu = Option.match(app, {
					onNone: () =>
						Option.liftPredicate(
							0,
							() => Option.isSome(apps) && Duration.equals(sample.appsCoverage, sample.memoryCoverage)
						),
					onSome: found => found.cpu
				})
				return {...sampleSpan(history.samples, sample, index, coverage), value: cpu}
			})
			MutableHashMap.set(chart.apps, owner, value)
			return value
		})
	)
}

export function machineReadings(history?: MachineHistory) {
	if (history === undefined) return []
	return chartReadings(history).machine
}

export function appFigures(item: InventoryItem, latest?: Sample) {
	const processes = Option.getOrElse(item.processes, Array.empty)
	const reading = pipe(
		Option.fromUndefinedOr(latest),
		Option.flatMap(appsOf),
		Option.flatMap(Record.get(itemOwner(item)))
	)
	const cpu = Array.flatMap(processes, process => Option.toArray(process.cpu))
	return {
		cpu: Boolean.match(Array.isArrayNonEmpty(cpu) && cpu.length === processes.length, {
			onFalse: () => Option.flatMap(reading, app => app.cpu),
			onTrue: () => Option.some(Number.sumAll(cpu))
		}),
		memory: Boolean.match(Array.isReadonlyArrayNonEmpty(processes), {
			onFalse: () => Option.map(reading, app => app.memory),
			onTrue: () =>
				pipe(
					processes,
					Array.map(process => process.memory),
					Number.sumAll,
					Option.some
				)
		})
	}
}

export function gibOf(bytes: number) {
	return fractionOf(bytes / 1024 ** 3)
}

// A gigabyte or more reads in GiB, so a row's figure leaves its name the room.
export function memoryOf(bytes: number) {
	if (bytes < 1024 ** 3) return `${countOf(bytes / 1024 ** 2)} MiB`
	return `${gibOf(bytes)} GiB`
}

// Restarts in the last ten minutes of the chart.
export function restartReason(restarts: readonly DateTime.Utc[], now: DateTime.Utc) {
	const recent = Array.filter(restarts, at => axisPosition(at, now) >= 100 - 100 / 6 && axisPosition(at, now) <= 100)
	if (Array.isArrayEmpty(recent)) return undefined
	if (recent.length === 1) return 'Restarted once in 10 min'
	return `Restarted ${recent.length} times in 10 min`
}

export function cpuPercentOf(value: number) {
	const rounded = roundedPercent(value)
	if (rounded !== 0 && Math.abs(rounded) < 0.1) return `${rounded.toPrecision(2)}%`
	return percentOf(rounded)
}

type Samples = AppHour['processes'][number]['samples']
const traces = new WeakMap<Samples, readonly Reading[]>()

function processReadingsOf(samples: Samples) {
	const cached = traces.get(samples)
	if (cached !== undefined) return cached
	const readings = Array.map(samples, (sample, index) => {
		const at = DateTime.toEpochMillis(sample.time)
		const since = pipe(
			samples,
			Array.get(index - 1),
			Option.match({onNone: () => at - 5000, onSome: previous => DateTime.toEpochMillis(previous.time)})
		)
		return {
			from: DateTime.makeUnsafe(
				Boolean.match(at - since <= 8000, {onFalse: () => at - 5000, onTrue: Function.constant(since)})
			),
			time: sample.time,
			value: sample.cpu
		}
	})
	traces.set(samples, readings)
	return readings
}

function labelOf(label: ProcessLabel) {
	return pipe([label.name, label.detail], Array.filter(String.isNonEmpty), Array.join(' '))
}

type Role = {readonly cpu: Option.Option<number>; readonly label: ProcessLabel; readonly memory: number}

function rowOf(role: Role, key: string, depth: number, readings?: readonly Reading[], line = '') {
	return {
		cpu: Option.match(role.cpu, {onNone: Function.constant('—'), onSome: cpuPercentOf}),
		depth,
		key,
		label: labelOf(role.label),
		line,
		memory: memoryOf(role.memory),
		readings
	}
}

export function processRows(item: InventoryItem, now: DateTime.Utc, history?: AppHour) {
	const live = Option.getOrElse(item.processes, Array.empty)
	const current = processTrackUsage(live)
	const groups = Array.groupBy(live, row => processKey(row.label))
	const past = Record.fromIterableBy(history?.processes ?? [], track => track.key)
	const instance = MutableHashMap.empty<string, number>()

	function readings(key: string) {
		return pipe(
			past,
			Record.get(key),
			Option.match({onNone: Array.empty<Reading>, onSome: track => processReadingsOf(track.samples)})
		)
	}

	function visit(nodes: readonly ProcessNode[], depth: number): readonly ReturnType<typeof rowOf>[] {
		return Array.flatMap(nodes, node => {
			const key = processKey(node.label)
			const index = pipe(instance, MutableHashMap.get(key), Option.getOrElse(Function.constant(0)))
			MutableHashMap.set(instance, key, index + 1)
			return [
				rowOf(
					node,
					`live:${key}:${index}`,
					depth,
					Boolean.match(groups[key]?.length === 1 && Array.isReadonlyArrayEmpty(past[key]?.samples ?? []), {
						onFalse: Function.constUndefined,
						onTrue: Array.empty<Reading>
					})
				),
				...visit(node.children, depth + 1)
			]
		})
	}

	return [
		...visit(processTree(live, {live: true}), 0),
		// The samples describe every instance that ran then, even when only one is still live.
		...Array.flatMap(current, role => {
			const count = groups[role.key]?.length ?? 0
			const trace = readings(role.key)
			if (count <= 1 && Array.isReadonlyArrayEmpty(trace)) return []
			return [
				rowOf(
					role,
					role.key,
					0,
					trace,
					Boolean.match(count > 1, {
						onFalse: Function.constant('All instances over time'),
						onTrue: () => `All ${count} live instances`
					})
				)
			]
		}),
		...Array.flatMap(history?.processes ?? [], track => {
			if (Record.has(groups, track.key)) return []
			return pipe(
				track.samples,
				Array.findLast(sample => {
					const at = axisPosition(sample.time, now)
					return at >= 0 && at <= 100
				}),
				Option.map(sample =>
					rowOf(
						{...sample, label: track.label},
						track.key,
						0,
						processReadingsOf(track.samples),
						`Last measured at ${clockOf(sample.time)}`
					)
				),
				Option.toArray
			)
		})
	]
}

// The note uses the same window and clipping as the chart.
export function summary(readings: readonly Reading[], now: DateTime.Utc, duration: Duration.Duration) {
	const start = chartWindow(duration, now).start
	const values = pipe(
		readings,
		Array.map(reading => {
			const left = DateTime.max(reading.from, start)
			const right = DateTime.min(reading.time, now)
			return Option.filter(reading.value, () => DateTime.isLessThan(left, right))
		}),
		Array.getSomes
	)
	if (Array.isArrayEmpty(values)) return ''
	return `peak ${cpuPercentOf(Array.reduce(values, 0, Number.max))} · mean ${cpuPercentOf(Number.sumAll(values) / values.length)}`
}

// What the history pane says about itself: a failed or stale read, or a source's problem; nothing when all is well.
export function historyStatus(
	model: {readonly appHistory: AppRead; readonly metrics: MetricsRead},
	snapshot: Snapshot
) {
	const history = Option.getOrUndefined(AsyncResult.value(model.metrics))
	const app = Option.getOrUndefined(AsyncResult.value(model.appHistory))
	const state = readState([model.metrics])
	const process = readState([model.appHistory])
	if (Option.contains(state, 'failed')) return {retry: true, text: 'Couldn’t load history'}
	if (Option.isSome(state) || history?.stale === true) return {retry: true, text: 'History may be out of date'}
	if (Option.contains(process, 'failed')) return {retry: true, text: 'Couldn’t load process history'}
	if (Option.isSome(process)) return {retry: true, text: 'Process history may be out of date'}
	if (Option.isSome(app?.processError ?? Option.none())) {
		return {retry: true, text: 'Process history may be out of date'}
	}
	if (Option.isSome(app?.restartError ?? Option.none())) {
		return {retry: true, text: 'Restart history may be out of date'}
	}
	const problems = [
		...Array.flatMap(snapshot.sources, source =>
			Option.toArray(Option.map(source.error, reason => `${source.name}: ${reason}`))
		),
		...Option.toArray(history?.error ?? Option.none())
	]
	if (Array.isArrayNonEmpty(problems)) return {retry: false, text: Array.join(problems, ' · ')}
	return undefined
}

type Distribution = {apps: Record<AppId, number>; system: number}

function memoryShares(sample: Sample) {
	return pipe(
		sample.apps,
		Option.filter(
			() =>
				sample.memoryTotal > 0 &&
				Duration.isPositive(sample.memoryCoverage) &&
				Duration.equals(sample.appsCoverage, sample.memoryCoverage)
		),
		Option.map(apps => {
			const total = Number.clamp((sample.memoryUsed / sample.memoryTotal) * 100, {maximum: 100, minimum: 0})
			const measured = Record.fromIterableWith(apps, app => [app.id, (app.memory / sample.memoryTotal) * 100])
			const used = Number.sumAll(Record.values(measured))
			// Cgroup memory and machine memory are sampled separately. Fit the bands inside reported use.
			const fit = Boolean.match(used > total, {onFalse: Function.constant(1), onTrue: () => total / used})
			return {apps: Record.map(measured, value => value * fit), system: Number.max(0, total - used)}
		})
	)
}

function cpuShares(sample: Sample) {
	if (
		!Duration.isPositive(sample.cpuCoverage) ||
		!Duration.equals(sample.cpuCoverage, sample.memoryCoverage) ||
		!Duration.equals(sample.cpuCoverage, sample.appsCoverage)
	) {
		return Option.none()
	}
	return Option.flatMap(Option.all({apps: sample.apps, total: sample.cpu}), measured =>
		pipe(
			measured.apps,
			Array.map(app =>
				pipe(
					app.cpu,
					Option.filter(() =>
						Option.exists(app.cpuCoverage, coverage => Duration.equals(coverage, sample.cpuCoverage))
					),
					Option.map(value => [app.id, value] as const)
				)
			),
			Option.all,
			Option.flatMap(entries => {
				const system = measured.total - Number.sumAll(Array.map(entries, entry => entry[1]))
				return Option.liftPredicate(
					{apps: Record.fromEntries(entries), system: Number.max(0, system)} satisfies Distribution,
					() => system >= -1e-9
				)
			})
		)
	)
}

function peaks(distributions: readonly Option.Option<Distribution>[]) {
	return pipe(
		distributions,
		Array.getSomes,
		Array.flatMap(row => Record.toEntries(row.apps)),
		Array.groupBy(entry => entry[0]),
		Record.map(entries => Array.reduce(entries, 0, (peak, entry) => Number.max(peak, entry[1])))
	)
}

function sampledWorkloads(history: MachineHistory) {
	const spans = {
		cpu: Array.map(history.samples, (sample, index) => sampleSpan(history.samples, sample, index, sample.cpuCoverage)),
		memory: Array.map(history.samples, (sample, index) =>
			sampleSpan(history.samples, sample, index, sample.memoryCoverage)
		)
	}
	const cpu = Array.map(history.samples, cpuShares)
	const memory = Array.map(history.samples, memoryShares)
	const cpuPeak = peaks(cpu)
	const memoryPeak = peaks(memory)
	const ranked = pipe(
		Array.dedupe([...Record.keys(cpuPeak), ...Record.keys(memoryPeak)]),
		Array.map(id => ({cpu: cpuPeak[id] ?? 0, id, memory: memoryPeak[id] ?? 0})),
		Array.sort(Order.mapInput(Order.flip(Number.Order), (app: {memory: number}) => app.memory))
	)
	return {cpu, memory, ranked, spans}
}

const usages = new WeakMap<MachineHistory, ReturnType<typeof sampledWorkloads>>()

export function workloadUsage(history?: MachineHistory) {
	if (history === undefined) return undefined
	const saved = usages.get(history)
	if (saved !== undefined) return saved
	const usage = sampledWorkloads(history)
	usages.set(history, usage)
	return usage
}

type WorkloadMetric = typeof WorkloadMetric.Type
export const WorkloadMetric = Schema.Literals(['cpu', 'memory'])

export function workloadSeries(usage: ReturnType<typeof sampledWorkloads>, metric: WorkloadMetric, selected?: AppId) {
	const [low, named] = Array.partition(
		usage.ranked,
		Filter.fromPredicate(app => app.cpu < 5 && app.memory < 5 && app.id !== selected)
	)
	const bands: readonly BandId[] = [
		...Array.map(named, app => app.id),
		...Boolean.match(Array.isArrayNonEmpty(low), {onFalse: Array.empty<'other'>, onTrue: () => ['other' as const]}),
		'system'
	]
	const bins = Array.getSomes(
		Array.zipWith(usage[metric], usage.spans[metric], (reading, span) =>
			Option.map(reading, row => ({
				at: DateTime.toEpochMillis(span.time),
				from: DateTime.toEpochMillis(span.from),
				values: Array.map(bands, id => {
					if (id === 'system') return row.system
					if (id === 'other') return Number.sumAll(Array.map(low, app => row.apps[app.id] ?? 0))
					return row.apps[id] ?? 0
				})
			}))
		)
	)
	return {bands, bins}
}

export function diskReadings(total: number, history?: MachineHistory) {
	if (history === undefined || total <= 0) return []
	return Array.map(
		history.samples,
		(sample, index) =>
			({
				...sampleSpan(history.samples, sample, index, sample.storageCoverage),
				value: Option.map(sample.storageUsed, used => Number.clamp((used / total) * 100, {maximum: 100, minimum: 0}))
			}) satisfies Reading
	)
}
