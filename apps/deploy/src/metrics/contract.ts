import type {DateTime} from 'effect'
import {Duration, Option, Schema, SchemaGetter, SchemaParser, Struct, pipe} from 'effect'

import {Model} from 'effect/schema'

import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, DurationFromSeconds} from '@deslop/runtime/shared/time'

import {AppId, TextFromEmpty} from '#inventory/contract.ts'

export type HistoryMinutes = typeof HistoryMinutes.Type
// The shared time frames, and the ten days read_resource_history also answers, in minutes.
export const HistoryMinutes = Schema.Literals([10, 60, 1440, 10_080, 14_400, 43_200])

// A range, encoded in minutes for the URL and metrics queries.
export class HistoryQuery extends Schema.Class<HistoryQuery, {readonly brand: unique symbol}>('deploy/HistoryQuery')({
	minutes: pipe(
		HistoryMinutes,
		Schema.decodeTo(Schema.Duration, {
			decode: SchemaGetter.transform(Duration.minutes),
			encode: SchemaGetter.transformEffect(range =>
				pipe(range, Duration.toMinutes, SchemaParser.decodeUnknownEffect(HistoryMinutes))
			)
		})
	)
}) {}

// How long a point's readings of one kind were measured, in milliseconds: one second per reading, so time between `since` and `time` that went unread doesn't weigh in its average.
export type Coverage = typeof Coverage.Type
export const Coverage = pipe(Schema.Int, Schema.decodeTo(DurationFromFiniteMillis))

// One app's measurement; its first has no CPU to difference.
export class AppMeasurement extends Schema.Class<AppMeasurement, {readonly brand: unique symbol}>(
	'deploy/AppMeasurement'
)({cpu: Schema.OptionFromOptionalKey(Schema.Finite), id: AppId, memory: Schema.Finite}) {}

// An app in a point: how long its CPU was measured within the point's apps coverage, which its own average weighs by.
export class AppSample extends Schema.Class<AppSample, {readonly brand: unique symbol}>('deploy/AppSample')({
	...AppMeasurement.fields,
	cpuCoverage: Schema.OptionFromOptionalKey(Coverage)
}) {
	// A single reading covers the whole time its point measured apps when it read the CPU, and none otherwise.
	static measured(app: AppMeasurement, coverage: Duration.Duration) {
		return AppSample.make(
			Struct.assign(app, {
				cpuCoverage: Option.some(Option.match(app.cpu, {onNone: () => Duration.zero, onSome: () => coverage}))
			})
		)
	}
}

// One point of the machine's history in the series of one spacing: its readings from `since` to `time`, each averaged over the time it was measured.
export class MachineSample extends Model.Class<MachineSample>('MachineSample')({
	// Apps measured with none above the cutoff are an empty list, not an unread one.
	appsCoverage: Coverage,
	cpu: Model.FieldOption(Schema.Finite),
	cpuCoverage: Coverage,
	memoryCoverage: Coverage,
	memoryTotal: Schema.Finite,
	memoryUsed: Schema.Finite,
	since: pipe(Schema.Int, Schema.decodeTo(DateTimeUtcFromFiniteMillis)),
	// The series' spacing in milliseconds: each range reads the one whose 60 slots hold a few points each.
	step: pipe(Schema.Int, Schema.decodeTo(DurationFromFiniteMillis)),
	// The machine's used space in bytes, summed over its mounted disks.
	storageCoverage: Coverage,
	storageUsed: Model.FieldOption(Schema.Finite),
	time: pipe(Schema.Int, Schema.decodeTo(DateTimeUtcFromFiniteMillis))
}) {
	static readonly table = 'samples'
}

// The disk space one listed workload owns, in bytes: its data directories, or a container's image, writable layer and volumes, each shared one counted once and split between its users.
export class AppStorage extends Schema.Class<AppStorage, {readonly brand: unique symbol}>('deploy/AppStorage')({
	id: AppId,
	used: Schema.Finite
}) {}

// The chart's machine point with its app rows joined back in.
export class Sample extends Model.Class<Sample>('Sample')({
	...MachineSample.fields,
	// The newest disk reading of every listed workload that owns any, refreshed every few minutes; none before the first.
	appStorage: AppStorage.pipe(Schema.Array, Model.JsonFromString, Model.FieldOption),
	apps: AppSample.pipe(Schema.Array, Model.JsonFromString, Model.FieldOption)
}) {}

export class Disk extends Schema.Class<Disk, {readonly brand: unique symbol}>('deploy/Disk')({
	mount: Schema.String,
	total: Schema.Finite,
	used: Schema.Finite
}) {}

// A history read once: the averages of the range's 60 slots with how long each was measured, none where nothing was read.
export class HistoryRead extends Schema.Class<HistoryRead, {readonly brand: unique symbol}>('deploy/HistoryRead')({
	disks: Schema.Array(Disk),
	error: TextFromEmpty,
	// The newest measurement, independent of the range's accumulated samples.
	latestCpu: Schema.OptionFromOptionalKey(Schema.Finite),
	load: Schema.Array(Schema.Finite),
	slots: Schema.Array(Schema.Option(Sample.json)),
	stale: Schema.Boolean,
	time: DateTimeUtcFromFiniteMillis
}) {}

// A run that ended: when, why, the most memory it held and how long it ran, as far as systemd recorded them.
export class AppStop extends Schema.Class<AppStop, {readonly brand: unique symbol}>('deploy/AppStop')({
	at: DateTimeUtcFromFiniteMillis,
	memory: Schema.OptionFromOptionalKey(Schema.Finite),
	ran: Schema.OptionFromOptionalKey(DurationFromFiniteMillis),
	reason: Schema.String
}) {}

// The starts recorded in the last hour of every app Deploy owns, and how its runs ended, the newest first, read together so the list marks each at first glance. An app with neither is absent.
export type AppStarts = readonly {
	readonly at: readonly DateTime.Utc[]
	readonly id: AppId
	readonly stops: readonly AppStop[]
}[]

export type CpuCounters = typeof CpuCounters.Type
export const CpuCounters = Schema.TupleWithRest(
	Schema.Tuple([
		Schema.FiniteFromString,
		Schema.FiniteFromString,
		Schema.FiniteFromString,
		Schema.FiniteFromString,
		Schema.FiniteFromString
	]),
	[Schema.FiniteFromString]
)

export type LoadAverages = typeof LoadAverages.Type
export const LoadAverages = Schema.Array(Schema.FiniteFromString)

export type CgroupPath = typeof CgroupPath.Type
export const CgroupPath = Schema.brand('DeployCgroupPath')(Schema.String)

export type MetricSeries = typeof MetricSeries.Type
export const MetricSeries = Schema.Array(Schema.OptionFromNullOr(Schema.Finite))

export class AppUsage extends Schema.Class<AppUsage, {readonly brand: unique symbol}>('deploy/AppUsage')({
	cpu: Schema.OptionFromOptionalKey(Schema.Finite),
	// The newest disk space it owns, absent for a workload without a directory Deploy may open.
	diskMib: Schema.OptionFromOptionalKey(Schema.Int),
	mib: Schema.Int,
	name: Schema.String
}) {}

export type ResourceSort = typeof ResourceSort.Type
export const ResourceSort = Schema.Literals(['cpu', 'memory', 'disk'])

export class AppResourceUsage extends AppUsage.extend<AppResourceUsage>('deploy/AppResourceUsage')({
	cpuMax: Schema.OptionFromOptionalKey(Schema.Finite),
	mibMax: Schema.Int
}) {}

export class MachineNow extends Schema.Class<MachineNow, {readonly brand: unique symbol}>('deploy/MachineNow')({
	cpuPct: Schema.OptionFromOptionalKey(Schema.Finite),
	diskGiB: Schema.OptionFromOptionalKey(Schema.Finite),
	diskTotalGiB: Schema.OptionFromOptionalKey(Schema.Finite),
	load: Schema.OptionFromOptionalKey(Schema.Array(Schema.Finite)),
	memoryGiB: Schema.Finite,
	memoryTotalGiB: Schema.Finite
}) {}

export class ResourceHistory extends Schema.Class<ResourceHistory, {readonly brand: unique symbol}>(
	'deploy/ResourceHistory'
)({
	apps: Schema.Array(AppUsage),
	cpuPct: MetricSeries,
	diskPct: MetricSeries,
	error: Schema.OptionFromOptionalKey(Schema.String),
	from: Schema.DateTimeUtcFromString,
	memoryPct: MetricSeries,
	now: Schema.OptionFromOptionalKey(MachineNow),
	stale: Schema.OptionFromOptionalKey(Schema.Literal(true)),
	stepSeconds: DurationFromSeconds
}) {}

export class Counters extends Schema.Class<Counters, {readonly brand: unique symbol}>('deploy/Counters')({
	cpuIdle: DurationFromFiniteMillis,
	cpuTotal: DurationFromFiniteMillis,
	time: DateTimeUtcFromFiniteMillis,
	uptime: DurationFromSeconds
}) {}

export class AppHistory extends Model.Class<AppHistory>('AppHistory')({
	app: AppId,
	cpu: Model.FieldOption(Schema.Finite),
	cpuCoverage: Model.FieldOption(Coverage),
	memory: Schema.Finite,
	since: MachineSample.fields.since,
	step: MachineSample.fields.step
}) {
	static readonly table = 'app_samples'
}

export class AppStorageHistory extends Model.Class<AppStorageHistory>('AppStorageHistory')({
	app: AppId,
	since: MachineSample.fields.since,
	step: MachineSample.fields.step,
	used: Schema.Finite
}) {
	static readonly table = 'app_storage'
}

// A measurement before it joins a series: its apps are readings that have no coverage of their own yet.
export class Point extends Schema.Class<Point, {readonly brand: unique symbol}>('deploy/Point')({
	...Struct.omit(Sample.fields, ['apps', 'appStorage', 'since', 'step']),
	appStorage: Schema.Option(Schema.Array(AppStorage)),
	apps: Schema.Option(Schema.Array(AppMeasurement))
}) {}

// What the history reads or writes, each failing on its own.
export type MetricSource = typeof MetricSource.Type
export const MetricSource = Schema.Literals(['apps', 'disks', 'sample', 'save'])
