import {Array, DateTime, Duration, Filter, MutableHashMap, Number, Option, Order, Record, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {axisPosition, ruler} from '@deslop/components/chart'
import type {ReadingOptions} from '@deslop/components/chart'
import {readState} from '@deslop/runtime/client/shell'
import {countFormat, fractionFormat, percentOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployReadFailure, rangeOf} from '#reads'
import type {DeployRoute} from '#reads'

import {AppHour, MachineHistory} from './contract.ts'
import type {AppSample, BandId, Sample} from './contract.ts'
import {chartWindow, roundedPercent, sampleSpan} from './shared.ts'

import {AppId} from '#inventory/contract.ts'
import type {InventoryItem, Snapshot} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

const MetricsRead = AsyncResult.Schema({error: DeployReadFailure, success: MachineHistory})

const AppRead = AsyncResult.Schema({error: DeployReadFailure, success: AppHour})

export type MetricsRead = typeof MetricsRead.Type

export type AppRead = typeof AppRead.Type

export type Held = typeof metricsFields.held.Type

// This part of the screen's model and the messages that fill it.
export const metricsFields = {
	appHistory: AppRead,
	// The history of the range left, which the iPhone's board keeps drawing until the new range's arrives.
	held: Schema.OptionFromUndefinedOr(Schema.Struct({history: MachineHistory, range: TimeFrame})),
	metrics: MetricsRead
}

export const metricsMessages = {
	AppHistory: {id: AppId, result: AppRead},
	Metrics: {range: TimeFrame, result: MetricsRead}
}

export function heldOnRoute(model: {held: Held; metrics: MetricsRead; route: DeployRoute}, route: DeployRoute) {
	if (rangeOf(model.route) === rangeOf(route)) return model.held
	return Option.match(AsyncResult.value(model.metrics), {
		onNone: () => model.held,
		onSome: history => Option.some({history, range: rangeOf(model.route)})
	})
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

type ChartReadings = {
	readonly apps: MutableHashMap.MutableHashMap<AppId, readonly ReadingOptions[]>
	readonly machine: readonly ReadingOptions[]
}

const charts = new WeakMap<MachineHistory, ChartReadings>()

function chartReadings(history: MachineHistory) {
	const saved = charts.get(history)
	if (saved !== undefined) return saved
	const chart = {
		apps: MutableHashMap.empty<AppId, readonly ReadingOptions[]>(),
		machine: Array.map(
			history.samples,
			(sample, index) =>
				({
					...sampleSpan(history.samples, sample, index, sample.cpuCoverage),
					value: sample.cpu
				}) satisfies ReadingOptions
		)
	}
	charts.set(history, chart)
	return chart
}

export function appReadings(item: InventoryItem, read: Option.Option<MachineHistory>) {
	return Option.match(read, {
		onNone: Array.empty<ReadingOptions>,
		onSome: history => {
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
	})
}

export function machineReadings(history: Option.Option<MachineHistory>) {
	return Option.match(history, {onNone: Array.empty<ReadingOptions>, onSome: found => chartReadings(found).machine})
}

export function appFigures(item: InventoryItem, latest: Option.Option<Sample>) {
	const processes = Option.getOrElse(item.processes, Array.empty)
	const reading = pipe(latest, Option.flatMap(appsOf), Option.flatMap(Record.get(itemOwner(item))))
	const cpu = Array.flatMap(processes, process => Option.toArray(process.cpu))
	return {
		cpu:
			Array.isArrayNonEmpty(cpu) && cpu.length === processes.length
				? Option.some(Number.sumAll(cpu))
				: Option.flatMap(reading, app => app.cpu),
		memory: Array.isReadonlyArrayNonEmpty(processes)
			? pipe(
					processes,
					Array.map(process => process.memory),
					Number.sumAll,
					Option.some
				)
			: Option.map(reading, app => app.memory)
	}
}

export function gibOf(bytes: number) {
	return fractionFormat.format(bytes / 1024 ** 3)
}

// A gigabyte or more reads in GiB, so a row's figure leaves its name the room.
export function memoryOf(bytes: number) {
	if (bytes < 1024 ** 3) return `${countFormat.format(bytes / 1024 ** 2)} MiB`
	return `${gibOf(bytes)} GiB`
}

// Restarts in the last ten minutes of the chart.
export function restartReason(restarts: readonly DateTime.Utc[], now: DateTime.Utc) {
	const recent = Array.filter(restarts, at =>
		Number.between(axisPosition(at, now), {maximum: 100, minimum: 100 - 100 / 6})
	)
	if (Array.isArrayEmpty(recent)) return undefined
	if (recent.length === 1) return 'Restarted once in 10 min'
	return `Restarted ${recent.length} times in 10 min`
}

export function cpuPercentOf(value: number) {
	const rounded = roundedPercent(value)
	if (rounded !== 0 && Math.abs(rounded) < 0.1) return `${rounded.toPrecision(2)}%`
	return percentOf(rounded)
}

// The note uses the same window and clipping as the chart.
export function summary(readings: readonly ReadingOptions[], now: DateTime.Utc, duration: Duration.Duration) {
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
	// Each kind of reading covers its own measured time; the chart's point spans the time they share.
	const spans = {
		cpu: Array.map(history.samples, (sample, index) =>
			sampleSpan(history.samples, sample, index, Duration.min(sample.cpuCoverage, sample.appsCoverage))
		),
		memory: Array.map(history.samples, (sample, index) =>
			sampleSpan(history.samples, sample, index, Duration.min(sample.memoryCoverage, sample.appsCoverage))
		)
	}
	const cpu = Array.map(history.samples, (sample: Sample) => {
		if (!Duration.isPositive(sample.cpuCoverage) || !Duration.isPositive(sample.appsCoverage)) return Option.none()
		const apps = Option.getOrUndefined(sample.apps)
		const total = Option.getOrUndefined(sample.cpu)
		if (apps === undefined || total === undefined) return Option.none()
		const measured = Array.getSomes(Array.map(apps, app => Option.map(app.cpu, value => [app.id, value] as const)))
		const system = total - Number.sumAll(Array.map(measured, entry => entry[1]))
		if (!(system >= -1e-9)) return Option.none()
		return Option.some({apps: Record.fromEntries(measured), system: Number.max(0, system)} satisfies Distribution)
	})
	const memory = Array.map(history.samples, (sample: Sample) =>
		pipe(
			sample.apps,
			Option.filter(
				() =>
					sample.memoryTotal > 0 &&
					Duration.isPositive(sample.memoryCoverage) &&
					Duration.isPositive(sample.appsCoverage)
			),
			Option.map(apps => {
				const total = Number.clamp((sample.memoryUsed / sample.memoryTotal) * 100, {maximum: 100, minimum: 0})
				const measured = Record.fromIterableWith(apps, app => [app.id, (app.memory / sample.memoryTotal) * 100])
				const used = Number.sumAll(Record.values(measured))
				// Cgroup memory and machine memory are sampled separately. Fit the bands inside reported use.
				const fit = used > total ? total / used : 1
				return {apps: Record.map(measured, value => value * fit), system: Number.max(0, total - used)}
			})
		)
	)
	const cpuPeak = peaks(cpu)
	const memoryPeak = peaks(memory)

	return {
		cpu,
		memory,
		ranked: pipe(
			Array.dedupe([...Record.keys(cpuPeak), ...Record.keys(memoryPeak)]),
			Array.map(id => ({cpu: cpuPeak[id] ?? 0, id, memory: memoryPeak[id] ?? 0})),
			Array.sort(Order.mapInput(Order.flip(Number.Order), (app: {memory: number}) => app.memory))
		),
		spans
	}
}

const usages = new WeakMap<MachineHistory, ReturnType<typeof sampledWorkloads>>()

export function workloadUsage(history: Option.Option<MachineHistory>) {
	return Option.map(history, found => {
		const saved = usages.get(found)
		if (saved !== undefined) return saved
		const usage = sampledWorkloads(found)
		usages.set(found, usage)
		return usage
	})
}

// The labels along the time axis of a chart over each range.
export const RULERS: Record<TimeFrame, readonly string[]> = {
	'1h': ruler,
	'7d': ['−7d', '−5.25d', '−3.5d', '−1.75d', 'now'],
	'10m': ['−10m', '−7.5m', '−5m', '−2.5m', 'now'],
	'24h': ['−24h', '−18h', '−12h', '−6h', 'now'],
	'30d': ['−30d', '−22.5d', '−15d', '−7.5d', 'now']
}

type WorkloadMetric = typeof WorkloadMetric.Type

export const WorkloadMetric = Schema.Literals(['cpu', 'memory'])

export function workloadSeries(
	usage: ReturnType<typeof sampledWorkloads>,
	metric: WorkloadMetric,
	selected: Option.Option<AppId>
) {
	const [low, named] = Array.partition(
		usage.ranked,
		Filter.fromPredicate(app => app.cpu < 5 && app.memory < 5 && !Option.contains(selected, app.id))
	)
	const bands: readonly BandId[] = [
		...Array.map(named, app => app.id),
		...(Array.isArrayNonEmpty(low) ? ['other' as const] : Array.empty<'other'>()),
		'system'
	]

	return {
		bands,
		bins: Array.getSomes(
			Array.zipWith(usage[metric], usage.spans[metric], (reading, span) =>
				Option.map(reading, row => {
					const other = Number.sumAll(Array.map(low, app => row.apps[app.id] ?? 0))
					return {
						at: DateTime.toEpochMillis(span.time),
						from: DateTime.toEpochMillis(span.from),
						values: Array.map(bands, id => {
							if (id === 'system') return row.system
							if (id === 'other') return other
							return row.apps[id] ?? 0
						})
					}
				})
			)
		)
	}
}

export function diskReadings(total: number, read: Option.Option<MachineHistory>) {
	return pipe(
		read,
		Option.filter(() => total > 0),
		Option.match({
			onNone: Array.empty<ReadingOptions>,
			onSome: history =>
				Array.map(
					history.samples,
					(sample, index) =>
						({
							...sampleSpan(history.samples, sample, index, sample.storageCoverage),
							value: Option.map(sample.storageUsed, used =>
								Number.clamp((used / total) * 100, {maximum: 100, minimum: 0})
							)
						}) satisfies ReadingOptions
				)
		})
	)
}
