import {
	Array,
	Duration,
	Effect,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Tool} from 'effect/ai'

import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppResourceUsage, HistoryQuery, MachineNow, MetricSeries, ResourceHistory, ResourceSort} from './contract.ts'
import type {AppSample, HistoryRead, Sample} from './contract.ts'
import {Metrics} from './server.ts'
import {bandName, chartWindow, meansOf, roundedPercent} from './shared.ts'
import {resourcesAnswer} from './web.ts'

import {MachineHealth} from '#health/server.ts'
import {tilesByItem} from '#health/tiles.ts'
import type {AppId, Snapshot} from '#inventory/contract.ts'
import {itemOwner, ownerNames, workloadName} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

export type ResourceLimit = typeof ResourceLimit.Type
export const ResourceLimit = pipe(
	Schema.Int.check(Schema.isBetween({maximum: 15, minimum: 1})),
	Schema.withDecodingDefaultTypeKey(Effect.succeed(10))
)

export class ResourceHistoryInput extends Schema.Class<ResourceHistoryInput, {readonly brand: unique symbol}>(
	'deploy/ResourceHistoryInput'
)({
	app: Schema.OptionFromOptionalKey(
		Schema.String.annotate({description: 'A substring of an app or unit name to focus the read on matching apps.'})
	),
	limit: ResourceLimit.annotate({description: 'Maximum number of apps to return (1-15).'}),
	minutes: pipe(HistoryQuery.fields.minutes, Schema.withDecodingDefaultTypeKey(Effect.succeed(Duration.minutes(60)))),
	series: pipe(
		Schema.Boolean,
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false)),
		Schema.annotate({description: 'Include aligned 60-point history with null gaps when timing or spikes matter.'})
	),
	sort: pipe(
		ResourceSort,
		Schema.withDecodingDefaultTypeKey(Effect.succeed('memory' as const)),
		Schema.annotate({description: 'Rank apps by window mean cpu or memory.'})
	)
}) {}

export class MetricSummary extends Schema.Class<MetricSummary, {readonly brand: unique symbol}>('deploy/MetricSummary')(
	{
		last: Schema.OptionFromOptionalKey(Schema.Finite),
		max: Schema.OptionFromOptionalKey(Schema.Finite),
		mean: Schema.OptionFromOptionalKey(Schema.Finite),
		min: Schema.OptionFromOptionalKey(Schema.Finite),
		samples: Schema.Int
	}
) {
	static of(
		points: readonly Option.Option<number>[],
		slots: HistoryRead['slots'],
		coverage: (sample: Sample) => Duration.Duration
	) {
		const weighted = Array.reduce(points, {sum: 0, weight: 0}, (total, point, index) => {
			const weight = pipe(
				Array.get(slots, index),
				Option.flatten,
				Option.map(coverage),
				Option.map(Duration.toMillis),
				Option.getOrElse(Function.constant(0))
			)
			return Option.match(point, {
				onNone: () => total,
				onSome: reading => ({sum: total.sum + weight * reading, weight: total.weight + weight})
			})
		})
		const values = Array.getSomes(points)
		return MetricSummary.make({
			// The newest reading, even when the newest slot has none.
			last: Array.last(values),
			max: Array.match(values, {
				onEmpty: () => Option.none(),
				onNonEmpty: measured => Option.some(Array.max(measured, Order.Number))
			}),
			mean: weighted.weight > 0 ? Option.some(roundedPercent(weighted.sum / weighted.weight)) : Option.none(),
			min: Array.match(values, {
				onEmpty: () => Option.none(),
				onNonEmpty: measured => Option.some(Array.min(measured, Order.Number))
			}),
			samples: values.length
		})
	}
}

export class AppSeries extends Schema.Class<AppSeries, {readonly brand: unique symbol}>('deploy/AppSeries')({
	cpuPct: MetricSeries,
	mib: MetricSeries,
	name: Schema.String
}) {}

export class ResourceSeries extends Schema.Class<ResourceSeries, {readonly brand: unique symbol}>(
	'deploy/ResourceSeries'
)({
	apps: Schema.OptionFromOptionalKey(Schema.Array(AppSeries)),
	cpuPct: MetricSeries,
	diskPct: MetricSeries,
	memoryPct: MetricSeries
}) {}

export class ResourceSummary extends Schema.Class<ResourceSummary, {readonly brand: unique symbol}>(
	'deploy/ResourceSummary'
)(
	ResourceHistory.mapFields(fields => ({
		...fields,
		// The focus and ranking it was read with, so its view titles it without the call's arguments.
		app: Schema.OptionFromOptionalKey(Schema.String),
		apps: Schema.Array(AppResourceUsage),
		cpuPct: MetricSummary,
		diskPct: MetricSummary,
		host: Schema.String,
		memoryPct: MetricSummary,
		// The window it was read over, so its view reads the same one.
		minutes: HistoryQuery.fields.minutes,
		series: Schema.OptionFromOptionalKey(ResourceSeries),
		sort: ResourceSort
	}))
) {}

function gib(bytes: number) {
	return Number.round(bytes / 1024 ** 3, 1)
}

function mib(bytes: number) {
	return Number.round(bytes / 1024 ** 2, 0)
}

function measuredCpu(app: AppSample) {
	return Option.filter(app.cpu, () => !Option.exists(app.cpuCoverage, Duration.isZero))
}

type RankedApp = {
	readonly cpu: Option.Option<number>
	readonly id: AppId
	readonly memory: number
	readonly usage: AppResourceUsage
}

const cpuOrder = Order.mapInput(Order.flip(Order.Number), (entry: RankedApp) =>
	Option.getOrElse(entry.cpu, Function.constant(-1))
)
const memoryOrder = Order.mapInput(Order.flip(Order.Number), (entry: RankedApp) => entry.memory)
const byName = pipe(
	Order.String,
	Order.mapInput((entry: RankedApp) => String.toLowerCase(entry.usage.name)),
	Order.combine(Order.mapInput(Order.String, (entry: RankedApp) => entry.id))
)
const ORDERS = {
	cpu: pipe(cpuOrder, Order.combine(memoryOrder), Order.combine(byName)),
	memory: pipe(memoryOrder, Order.combine(cpuOrder), Order.combine(byName))
} satisfies Record<ResourceSort, Order.Order<RankedApp>>

// Focused window summary for agents: window-weighted app CPU/RAM means and peaks, optional app filter, explicit ranking and limit, and optional aligned 60-point series.
export function focusedResourceHistory(
	value: {readonly history: HistoryRead; readonly snapshot: Snapshot},
	input: ResourceHistoryInput
) {
	const labels = ownerNames(value.snapshot)
	const samples = Array.getSomes(value.history.slots)
	const latest = Array.last(samples)
	const storageTotal = Array.match(value.history.disks, {
		onEmpty: () => Option.none<number>(),
		onNonEmpty: disks => Option.some(Number.sumAll(Array.map(disks, Struct.get('total'))))
	})
	const query = pipe(input.app, Option.filter(String.isNonEmpty), Option.map(String.toLowerCase))
	const means = meansOf(samples)
	const peaks = pipe(
		samples,
		Array.flatMap(sample =>
			pipe(
				sample.apps,
				Option.filter(() => Duration.isPositive(sample.appsCoverage)),
				Option.getOrElse(Array.empty<AppSample>)
			)
		),
		Array.groupBy(Struct.get('id')),
		Record.map(rows => ({
			cpuMax: pipe(
				rows,
				Array.map(measuredCpu),
				Array.getSomes,
				Array.match({
					onEmpty: () => Option.none<number>(),
					onNonEmpty: values => Option.some(roundedPercent(Array.max(values, Order.Number)))
				})
			),
			mibMax: pipe(rows, Array.map(Struct.get('memory')), Array.max(Order.Number), mib)
		}))
	)

	const rankedApps = pipe(
		Record.collect(means.apps, (id, usage) => {
			const name = bandName(id, labels)
			const meanMib = Option.match(usage.memory, {onNone: Function.constant(0), onSome: mib})
			const peak = Record.get(peaks, id)
			return {
				cpu: usage.cpu,
				id,
				memory: Option.getOrElse(usage.memory, Function.constant(0)),
				usage: AppResourceUsage.make({
					cpu: Option.map(usage.cpu, roundedPercent),
					cpuMax: Option.flatMap(peak, Struct.get('cpuMax')),
					mib: meanMib,
					mibMax: Option.match(peak, {
						onNone: Function.constant(meanMib),
						onSome: found => Number.max(meanMib, found.mibMax)
					}),
					name
				})
			} satisfies RankedApp
		}),
		Array.filter(entry =>
			Option.match(query, {
				onNone: Function.constTrue,
				onSome: filter =>
					Array.some([entry.usage.name, entry.id], text => String.includes(String.toLowerCase(text), filter))
			})
		),
		Array.sort(ORDERS[input.sort]),
		Array.take(input.limit)
	)

	function series(read: (sample: Sample) => Option.Option<number>) {
		return Array.map(value.history.slots, slot => pipe(slot, Option.flatMap(read), Option.map(roundedPercent)))
	}

	const cpuSeries = series(point => point.cpu)
	const diskSeries = series(point => {
		const used = Option.getOrUndefined(point.storageUsed)
		const total = Option.getOrUndefined(storageTotal)
		if (Predicate.isUndefined(used) || Predicate.isUndefined(total) || total <= 0) return Option.none()
		return Option.some((used / total) * 100)
	})
	const memorySeries = series(point =>
		point.memoryTotal > 0 ? Option.some((point.memoryUsed / point.memoryTotal) * 100) : Option.none()
	)

	const slotApps = Array.map(value.history.slots, slot =>
		pipe(
			slot,
			Option.filter(sample => Duration.isPositive(sample.appsCoverage)),
			Option.flatMap(Struct.get('apps'))
		)
	)
	const focusedSeries =
		input.series && Option.isSome(query) && Array.isReadonlyArrayNonEmpty(rankedApps)
			? Option.some(
					Array.map(rankedApps, entry => {
						const readings = Array.map(slotApps, apps =>
							Option.flatMap(
								apps,
								Array.findFirst(app => app.id === entry.id)
							)
						)
						return AppSeries.make({
							cpuPct: Array.map(readings, reading =>
								pipe(reading, Option.flatMap(measuredCpu), Option.map(roundedPercent))
							),
							mib: Array.map(readings, reading => Option.map(reading, app => mib(app.memory))),
							name: entry.usage.name
						})
					})
				)
			: Option.none<readonly AppSeries[]>()

	return ResourceSummary.make({
		app: Option.filter(input.app, String.isNonEmpty),
		apps: Array.map(rankedApps, Struct.get('usage')),
		cpuPct: MetricSummary.of(cpuSeries, value.history.slots, Struct.get('cpuCoverage')),
		diskPct: MetricSummary.of(diskSeries, value.history.slots, Struct.get('storageCoverage')),
		error: value.history.error,
		from: chartWindow(input.minutes, value.history.time).start,
		host: value.snapshot.host,
		memoryPct: MetricSummary.of(memorySeries, value.history.slots, Struct.get('memoryCoverage')),
		minutes: input.minutes,
		now: Option.map(latest, point =>
			MachineNow.make({
				cpuPct: pipe(
					value.history.latestCpu,
					Option.orElse(() => point.cpu),
					Option.map(roundedPercent)
				),
				diskGiB: Option.map(point.storageUsed, gib),
				diskTotalGiB: Option.map(storageTotal, gib),
				load: Option.liftPredicate(value.history.load, Array.isReadonlyArrayNonEmpty),
				memoryGiB: gib(point.memoryUsed),
				memoryTotalGiB: gib(point.memoryTotal)
			})
		),
		series: Option.liftPredicate(
			ResourceSeries.make({apps: focusedSeries, cpuPct: cpuSeries, diskPct: diskSeries, memoryPct: memorySeries}),
			() => input.series
		),
		sort: input.sort,
		stale: Option.liftPredicate(true as const, () => value.history.stale),
		stepSeconds: Duration.divideUnsafe(input.minutes, 60)
	})
}

const readResourceHistory = Tool.make('read_resource_history', {
	description:
		'Inspect window-weighted CPU and RAM consumers, machine capacity and min/mean/max/last CPU, RAM and disk percentages over minutes (default 60). Filter with app, rank with sort (memory or cpu) and cap with limit. Set series=true for aligned 60-point history (including matched apps when app is set).',
	failure: DeployError,
	parameters: ResourceHistoryInput,
	success: ResourceSummary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const metricsTools = viewed(readResourceHistory, {title: 'Deploy resources'})

export const metricsToolHandlers = metricsTools.toLayer(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const machine = yield* Machine
		const metrics = yield* Metrics
		return metricsTools.of({
			read_resource_history: input =>
				Effect.zipWith(
					metrics.read(HistoryQuery.make({minutes: input.minutes})),
					machine.snapshot,
					(history, snapshot) => focusedResourceHistory({history, snapshot}, input),
					{concurrent: true}
				),
			// The apps the model was given, over the window it read.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const [history, snapshot, stands] = yield* Effect.all(
					[metrics.read(HistoryQuery.make({minutes: input.result.minutes})), machine.snapshot, health.newest],
					{concurrency: 'unbounded'}
				)
				const workloads = Array.filter(snapshot.items, item => item.kind === 'service' || item.kind === 'container')
				const ids = Record.fromIterableWith(workloads, item => Tuple.make(workloadName(item), itemOwner(item)))
				const standing = tilesByItem(stands)
				const tiles = Record.getSomes(
					Record.fromIterableWith(workloads, item => Tuple.make(workloadName(item), Record.get(standing, item.id)))
				)
				return yield* renderMcp(h => resourcesAnswer(h, input.result, {history, ids, tiles}))
			})
		})
	})
)
