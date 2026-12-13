import {Array, Duration, Effect, Number, Option, Order, Schema, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {HistoryQuery, MetricsRpcs, ResourceHistory} from './contract.ts'
import type {AppUsage, MachineHistory, Sample} from './contract.ts'
import {Metrics} from './server.ts'
import {bandName, chartWindow, roundedPercent} from './shared.ts'

import type {Snapshot} from '#inventory/contract.ts'
import {ownerNames} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {Machine} from '#machine/server.ts'

type MetricSummary = typeof MetricSummary.Type
const MetricSummary = Schema.Struct({
	last: Schema.OptionFromOptionalKey(Schema.Finite),
	max: Schema.OptionFromOptionalKey(Schema.Finite),
	min: Schema.OptionFromOptionalKey(Schema.Finite),
	samples: Schema.Int
})

const ResourceSummary = ResourceHistory.mapFields(fields => ({
	...fields,
	cpuPct: MetricSummary,
	diskPct: MetricSummary,
	memoryPct: MetricSummary,
	series: Schema.OptionFromOptionalKey(Schema.Struct(Struct.pick(fields, ['cpuPct', 'diskPct', 'memoryPct'])))
}))

export function metricSummary(points: readonly Option.Option<number>[]) {
	const values = Array.getSomes(points)
	return {
		// The newest reading, even when the newest slot has none.
		last: Array.last(values),
		max: Array.match(values, {
			onEmpty: () => Option.none(),
			onNonEmpty: measured => Option.some(Array.max(measured, Order.Number))
		}),
		min: Array.match(values, {
			onEmpty: () => Option.none(),
			onNonEmpty: measured => Option.some(Array.min(measured, Order.Number))
		}),
		samples: values.length
	}
}

export const metricsTools = Toolkit.make(
	Tool.make('read_resource_history', {
		description:
			'Inspect current capacity, memory-ranked consumers and min/max/last resource percentages with sample coverage. Set series=true to add the aligned 60-point history with null gaps when timing or spikes matter.',
		failure: DeployError,
		parameters: Schema.Struct({
			...HistoryQuery.fields,
			series: pipe(Schema.Boolean, Schema.withDecodingDefaultTypeKey(Effect.succeed(false)))
		}),
		success: ResourceSummary
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

function gib(bytes: number) {
	return Number.round(bytes / 1024 ** 3, 1)
}

export type HistoryRead = MachineHistory & {readonly slots: readonly Option.Option<Sample>[]}

// The same aligned readings and top consumers for the compact tool and the app's charts.
export function resourceHistory(value: {history: HistoryRead; snapshot: Snapshot}, minutes: Duration.Duration) {
	const labels = ownerNames(value.snapshot)
	const latest = Array.last(value.history.samples)
	const storageTotal = Array.match(value.history.disks, {
		onEmpty: () => Option.none<number>(),
		onNonEmpty: disks => Option.some(Number.sumAll(Array.map(disks, disk => disk.total)))
	})
	function series(read: (sample: Sample) => Option.Option<number>) {
		return Array.map(value.history.slots, slot => pipe(slot, Option.flatMap(read), Option.map(roundedPercent)))
	}

	return {
		apps: Option.match(latest, {
			onNone: () => [],
			onSome: point => {
				const sorted = Array.sort(
					pipe(
						point.apps,
						Option.getOrElse(Array.empty),
						Array.map(
							app =>
								({
									cpu: Option.map(app.cpu, roundedPercent),
									mib: Number.round(app.memory / 1024 ** 2, 0),
									name: bandName(app.id, labels)
								}) satisfies AppUsage
						)
					),
					pipe(
						Order.flip(Order.Number),
						Order.mapInput((app: AppUsage) => app.mib),
						Order.combine(Order.mapInput(Order.String, (app: AppUsage) => app.name))
					)
				)
				if (sorted.length <= 15) return sorted
				const rest = Array.drop(sorted, 15)
				const cpus = Array.getSomes(Array.map(rest, (app: AppUsage) => app.cpu))
				return [
					...Array.take(sorted, 15),
					{
						cpu: Array.match(cpus, {
							onEmpty: () => Option.none(),
							onNonEmpty: values => Option.some(roundedPercent(Number.sumAll(values)))
						}),
						mib: Number.sumAll(Array.map(rest, (app: AppUsage) => app.mib)),
						name: 'other'
					} satisfies AppUsage
				]
			}
		}),
		cpuPct: series(point => point.cpu),
		diskPct: series(point => {
			const used = Option.getOrUndefined(point.storageUsed)
			const total = Option.getOrUndefined(storageTotal)
			if (used === undefined || total === undefined || total <= 0) return Option.none()
			return Option.some((used / total) * 100)
		}),
		error: value.history.error,
		from: chartWindow(minutes, value.history.time).start,
		memoryPct: series(point =>
			point.memoryTotal > 0 ? Option.some((point.memoryUsed / point.memoryTotal) * 100) : Option.none()
		),
		now: Option.map(latest, point => ({
			cpuPct: Option.map(point.cpu, roundedPercent),
			diskGiB: Option.map(point.storageUsed, gib),
			diskTotalGiB: Option.map(storageTotal, gib),
			load: Option.liftPredicate(value.history.load, Array.isReadonlyArrayNonEmpty),
			memoryGiB: gib(point.memoryUsed),
			memoryTotalGiB: gib(point.memoryTotal)
		})),
		stale: Option.liftPredicate(true as const, () => value.history.stale),
		stepSeconds: Duration.divideUnsafe(minutes, 60)
	} satisfies ResourceHistory
}

export const metricsToolHandlers = metricsTools.toLayer(
	Effect.gen(function* () {
		const machine = yield* Machine
		const metrics = yield* Metrics
		return metricsTools.of({
			read_resource_history: Effect.fnUntraced(function* (input) {
				const history = resourceHistory(
					yield* Effect.all(
						{history: metrics.read({minutes: input.minutes}), snapshot: machine.snapshot},
						{concurrency: 'unbounded'}
					),
					input.minutes
				)
				return {
					...history,
					cpuPct: metricSummary(history.cpuPct),
					diskPct: metricSummary(history.diskPct),
					memoryPct: metricSummary(history.memoryPct),
					series: pipe(
						history,
						Struct.pick(['cpuPct', 'diskPct', 'memoryPct']),
						Option.liftPredicate(() => input.series)
					)
				}
			})
		})
	})
)

export const metricsHandlers = MetricsRpcs.toLayer(
	Effect.map(Metrics, metrics => MetricsRpcs.of({'metrics.app': metrics.watchApp, 'metrics.watch': metrics.watch}))
)
