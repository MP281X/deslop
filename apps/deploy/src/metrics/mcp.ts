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
	pipe
} from 'effect'

import {Tool} from 'effect/ai'

import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppResourceUsage, HistoryQuery, MachineNow, ResourceSort} from './contract.ts'
import type {AppSample, HistoryRead, Sample} from './contract.ts'
import {Metrics} from './server.ts'
import {bandName, chartWindow, meansOf, roundedPercent} from './shared.ts'

import {MachineHealth} from '#health/server.ts'
import {appsView} from '#health/web.ts'
import {MACHINE} from '#inventory/contract.ts'
import type {AppId, Snapshot} from '#inventory/contract.ts'
import {ownerNames, workloadName} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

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
	limit: ResourceLimit.pipe(Schema.annotateEncoded({description: 'Maximum number of apps to return (1-15).'})),
	minutes: pipe(HistoryQuery.fields.minutes, Schema.withDecodingDefaultTypeKey(Effect.succeed(Duration.minutes(60)))),
	sort: pipe(
		ResourceSort,
		Schema.withDecodingDefaultTypeKey(Effect.succeed('memory' as const)),
		Schema.annotateEncoded({description: 'Rank apps by window mean cpu or memory.'})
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

export class ResourceSummary extends Schema.Class<ResourceSummary, {readonly brand: unique symbol}>(
	'deploy/ResourceSummary'
)({
	// The focus and ranking it was read with, so its view shows the same without the call's arguments.
	app: Schema.OptionFromOptionalKey(Schema.String),
	apps: Schema.Array(AppResourceUsage),
	cpuPct: MetricSummary,
	diskPct: MetricSummary,
	error: Schema.OptionFromOptionalKey(Schema.String),
	from: Schema.DateTimeUtcFromString,
	host: Schema.String,
	memoryPct: MetricSummary,
	// The window it was read over, so its view reads the same one.
	minutes: HistoryQuery.fields.minutes,
	now: Schema.OptionFromOptionalKey(MachineNow),
	sort: ResourceSort,
	stale: Schema.OptionFromOptionalKey(Schema.Literal(true))
}) {}

function gib(bytes: number) {
	return Number.round(bytes / 1024 ** 3, 1)
}

function mib(bytes: number) {
	return Number.round(bytes / 1024 ** 2, 0)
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

// Focused window summary for agents: window-weighted app CPU/RAM means and peaks, optional app filter and explicit ranking and limit.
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
				Array.map(app => Option.filter(app.cpu, () => !Option.exists(app.cpuCoverage, Duration.isZero))),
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
		sort: input.sort,
		stale: Option.liftPredicate(true as const, () => value.history.stale)
	})
}

const readResourceHistory = Tool.make('read_resource_history', {
	description:
		'The machine’s capacity and min/mean/max/last CPU, RAM and disk percentages over minutes (default 60), and the mean and peak CPU and RAM of the apps that used the most; disk is the machine’s alone.',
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
			// The tiles of the apps the model was given, over the window it read.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const [snapshot, stands] = yield* Effect.all([machine.snapshot, health.newestOver(input.result.minutes)], {
					concurrency: 'unbounded'
				})
				const names = Array.map(input.result.apps, Struct.get('name'))
				const ids = pipe(
					snapshot.items,
					Array.filter(
						item => (item.kind === 'service' || item.kind === 'container') && Array.contains(names, workloadName(item))
					),
					Array.map(Struct.get('id')),
					Array.appendAll(Option.isNone(input.result.app) ? [MACHINE] : [])
				)
				const found = Array.filter(stands, stand => Array.isArrayNonEmpty(Array.intersection(stand.items, ids)))
				return yield* renderMcp(h => appsView(h, Array.map(found, Struct.get('tile')), {alone: ids.length === 1}))
			})
		})
	})
)
