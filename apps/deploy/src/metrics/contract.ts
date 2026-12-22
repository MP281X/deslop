import {Duration, Effect, Number, Option, Schema, SchemaGetter, SchemaParser, String, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, DurationFromSeconds} from '@deslop/runtime/shared/time'

import {AppId, AppRequest, INSTANCE_TRACK_PREFIX, ProcessTrack, TextFromEmpty} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

export type BandId = typeof BandId.Type
export const BandId = Schema.Union([AppId, Schema.Literals(['other', 'system'])])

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

// What an app used in a point: its share of the machine's CPU, none while unread, and its memory in bytes.
export class AppUse extends Schema.Class<AppUse, {readonly brand: unique symbol}>('deploy/AppUse')(
	Struct.pick(AppMeasurement.fields, ['cpu', 'memory'])
) {}

// One moment of the machine as a chart draws it: only what was measured then, so an unread value is absent and never zero.
export class HistoryPoint extends Schema.Class<HistoryPoint, {readonly brand: unique symbol}>('deploy/HistoryPoint')({
	apps: Schema.Record(AppId, AppUse),
	cpu: Schema.OptionFromOptionalKey(Schema.Finite),
	memory: Schema.OptionFromOptionalKey(Schema.Finite),
	memoryTotal: Schema.Finite,
	// The space used on the machine's disks, in bytes.
	storage: Schema.OptionFromOptionalKey(Schema.Finite),
	// The space each workload owns, which only a tool's ranking reads.
	storageApps: pipe(
		Schema.Record(AppId, Schema.Finite),
		Schema.withConstructorDefault(Effect.succeed({})),
		Schema.withDecodingDefaultKey(Effect.succeed({}))
	),
	time: DateTimeUtcFromFiniteMillis
}) {}

export class MachineHistory extends Schema.Class<MachineHistory, {readonly brand: unique symbol}>(
	'deploy/MachineHistory'
)({
	disks: Schema.Array(Disk),
	error: TextFromEmpty,
	points: Schema.Array(HistoryPoint),
	stale: Schema.Boolean,
	time: DateTimeUtcFromFiniteMillis
}) {}

// A history read once for a tool: its averages with how long each was measured, and those samples aligned to the range's 60 slots.
export class HistoryRead extends Schema.Class<HistoryRead, {readonly brand: unique symbol}>('deploy/HistoryRead')({
	...Struct.omit(MachineHistory.fields, ['points']),
	// The newest measurement, independent of the range's accumulated samples.
	latestCpu: Schema.OptionFromOptionalKey(Schema.Finite),
	load: Schema.Array(Schema.Finite),
	samples: Schema.Array(Sample.json),
	slots: Schema.Array(Schema.Option(Sample.json))
}) {}

// The most a process used within a clock minute, and when it last reached a new peak in it.
export class ProcessPeak extends ProcessTrack.extend<ProcessPeak>('deploy/ProcessPeak')({
	time: DateTimeUtcFromFiniteMillis
}) {}

export class ProcessUsage extends Schema.Class<ProcessUsage, {readonly brand: unique symbol}>('deploy/ProcessUsage')(
	Struct.pick(ProcessPeak.fields, ['cpu', 'memory', 'time'])
) {}

// A process's usage over the hour, labelled once.
export class ProcessHistory extends Schema.Class<ProcessHistory, {readonly brand: unique symbol}>(
	'deploy/ProcessHistory'
)({...Struct.pick(ProcessTrack.fields, ['key', 'label', 'parentKey']), samples: Schema.Array(ProcessUsage)}) {}

export class AppHour extends Schema.Class<AppHour, {readonly brand: unique symbol}>('deploy/AppHour')({
	processError: TextFromEmpty,
	processes: Schema.Array(ProcessHistory),
	restartError: TextFromEmpty,
	restartPending: Schema.Boolean,
	restarts: Schema.Array(DateTimeUtcFromFiniteMillis),
	time: DateTimeUtcFromFiniteMillis
}) {}

// The starts recorded in the last hour of every app Deploy owns, read together so the list marks each at first glance. An app with none is absent.
export class AppStarts extends Schema.Class<AppStarts, {readonly brand: unique symbol}>('deploy/AppStarts')({
	apps: Schema.Array(Schema.Struct({at: Schema.Array(DateTimeUtcFromFiniteMillis), id: AppId})),
	error: TextFromEmpty,
	time: DateTimeUtcFromFiniteMillis
}) {}

// Whole numbers travel in a few bytes where a fraction takes eight; a chart draws no finer.
export type ThousandthsFromInt = typeof ThousandthsFromInt.Type
export const ThousandthsFromInt = pipe(
	Schema.Int,
	Schema.decodeTo(Schema.Finite, {
		decode: SchemaGetter.transform(value => value / 1000),
		encode: SchemaGetter.transform(value => Number.round(value * 1000, 0))
	})
)
export type BytesFromKiB = typeof BytesFromKiB.Type
export const BytesFromKiB = pipe(
	Schema.Int,
	Schema.decodeTo(Schema.Finite, {
		decode: SchemaGetter.transform(value => value * 1024),
		encode: SchemaGetter.transform(value => Number.round(value / 1024, 0))
	})
)

// Revision zero is an atomic reset; subsequent revisions contain only changed or expired rows.

export class MachineHistoryFrame extends Schema.Class<MachineHistoryFrame, {readonly brand: unique symbol}>(
	'deploy/MachineHistoryFrame'
)({
	// Each app once, its readings beside the points they belong to: a name costs more than the numbers it repeats with.
	apps: Schema.Array(
		Schema.Struct({
			cpu: Schema.Array(Schema.OptionFromNullOr(ThousandthsFromInt)),
			id: AppId,
			memory: Schema.Array(Schema.OptionFromNullOr(BytesFromKiB))
		})
	),
	remove: Schema.Array(Schema.Int),
	revision: Schema.Int,
	status: MachineHistory.mapFields(Struct.omit(['points'])),
	upsert: Schema.Array(Schema.Tuple([Schema.Int, HistoryPoint.mapFields(Struct.omit(['apps', 'storageApps']))]))
}) {}

// An app like T3 Code starts thousands of processes an hour, so a frame leaves out the prefix all their keys share.
export type TrackKeyFromShort = typeof TrackKeyFromShort.Type
export const TrackKeyFromShort = pipe(
	Schema.String,
	Schema.decodeTo(Schema.String, {
		decode: SchemaGetter.transform(value => String.replace(value, /^:/u, INSTANCE_TRACK_PREFIX)),
		encode: SchemaGetter.transform(value =>
			String.startsWith(value, INSTANCE_TRACK_PREFIX) ? `:${String.slice(value, INSTANCE_TRACK_PREFIX.length)}` : value
		)
	})
)

export class AppHistoryFrame extends Schema.Class<AppHistoryFrame, {readonly brand: unique symbol}>(
	'deploy/AppHistoryFrame'
)({
	remove: Schema.Array(Schema.Int),
	revision: Schema.Int,
	status: AppHour.mapFields(Struct.omit(['processes'])),
	// Labels travel once per changed track, and a minute already sent carries only the peaks that rose.
	upsert: Schema.Array(
		ProcessHistory.mapFields(fields => ({
			...fields,
			key: TrackKeyFromShort,
			parentKey: Schema.OptionFromOptionalKey(TrackKeyFromShort),
			samples: Schema.Array(
				ProcessUsage.mapFields(usage => ({
					cpu: Schema.OptionFromOptionalKey(ThousandthsFromInt),
					memory: BytesFromKiB,
					time: usage.time
				}))
			)
		}))
	)
}) {}

export const MetricsRpcs = RpcGroup.make(
	Rpc.make('metrics.watch', {
		error: Schema.Union([AuthError, DeployError]),
		payload: HistoryQuery,
		stream: true,
		success: MachineHistoryFrame
	}),
	Rpc.make('metrics.app', {
		error: Schema.Union([AuthError, DeployError]),
		payload: AppRequest,
		stream: true,
		success: AppHistoryFrame
	}),
	Rpc.make('metrics.starts', {error: Schema.Union([AuthError, DeployError]), stream: true, success: AppStarts})
)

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

// One app's processes in one clock minute, numbered as the hour's chart numbers its slots.
export class ProcessMinute extends Model.Class<ProcessMinute>('ProcessMinute')({
	app: AppId,
	minute: Schema.Int,
	processes: Model.JsonFromString(Schema.Array(ProcessPeak))
}) {
	static readonly table = 'process_minutes'
}

// What the history reads or writes, each failing on its own.
export type MetricSource = typeof MetricSource.Type
export const MetricSource = Schema.Literals(['apps', 'disks', 'sample', 'save'])
