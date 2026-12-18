import {Duration, Option, Schema, SchemaGetter, SchemaParser, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, DurationFromSeconds} from '@deslop/runtime/shared/time'

import {AppId, AppRequest, ProcessTrack, ProcessLabel, TextFromEmpty} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

export type BandId = typeof BandId.Type
export const BandId = Schema.Union([AppId, Schema.Literals(['other', 'system'])])

// The range a read covers when the caller names none.
export const DEFAULT_RANGE = '24h' as const

export type HistoryMinutes = typeof HistoryMinutes.Type
// The shared time frames, and the ten days an app's detail sets its hour against, in minutes.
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

export class MachineHistory extends Schema.Class<MachineHistory, {readonly brand: unique symbol}>(
	'deploy/MachineHistory'
)({
	// The newest measurement, independent of the range's accumulated samples.
	disks: Schema.Array(Disk),
	error: TextFromEmpty,
	latestCpu: Schema.OptionFromOptionalKey(Schema.Finite),
	load: Schema.Array(Schema.Finite),
	samples: Schema.Array(Sample.json),
	stale: Schema.Boolean,
	time: DateTimeUtcFromFiniteMillis
}) {}

// A history read once, with its samples aligned to the range's 60 slots.
export class HistoryRead extends MachineHistory.extend<HistoryRead>('deploy/HistoryRead')({
	slots: Schema.Array(Schema.Option(Sample.json))
}) {}

const processUsageFields = Struct.pick(ProcessTrack.fields, ['cpu', 'memory'])
export type ProcessTracks = typeof ProcessTracks.Type
export const ProcessTracks = Schema.Array(ProcessTrack)

export class ProcessUsage extends Schema.Class<ProcessUsage, {readonly brand: unique symbol}>('deploy/ProcessUsage')({
	...processUsageFields,
	time: DateTimeUtcFromFiniteMillis
}) {}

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

// Revision zero is an atomic reset; subsequent revisions contain only changed or expired rows.

export class MachineHistoryFrame extends Schema.Class<MachineHistoryFrame, {readonly brand: unique symbol}>(
	'deploy/MachineHistoryFrame'
)({
	remove: Schema.Array(Schema.Int),
	revision: Schema.Int,
	status: MachineHistory.mapFields(Struct.omit(['samples'])),
	upsert: Schema.Array(Schema.Tuple([Schema.Int, Sample.json]))
}) {}

export class AppHistoryFrame extends Schema.Class<AppHistoryFrame, {readonly brand: unique symbol}>(
	'deploy/AppHistoryFrame'
)({
	remove: Schema.Array(Schema.Int),
	revision: Schema.Int,
	status: AppHour.mapFields(Struct.omit(['processes'])),
	// Labels travel once per changed track, not once per measurement in the reset.
	upsert: AppHour.fields.processes
}) {}

// Four-hour process means keyed by the same absolute slots as the ten-day chart.
export class ProcessDays extends Schema.Class<ProcessDays, {readonly brand: unique symbol}>('deploy/ProcessDays')({
	slots: Schema.Array(Schema.Tuple([Schema.Int, ProcessTracks]))
}) {}

export class ProcessDaysFrame extends Schema.Class<ProcessDaysFrame, {readonly brand: unique symbol}>(
	'deploy/ProcessDaysFrame'
)({
	remove: Schema.Array(Schema.Int),
	revision: Schema.Int,
	status: Schema.Struct({time: DateTimeUtcFromFiniteMillis}),
	upsert: ProcessDays.fields.slots
}) {}

export const MetricsRpcs = RpcGroup.make(
	Rpc.make('metrics.processDays', {
		error: Schema.Union([AuthError, DeployError]),
		payload: AppRequest,
		stream: true,
		success: ProcessDaysFrame
	}),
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
	// The newest disk space it owns, absent for a workload without a known directory.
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

export class ProcessSample extends Model.Class<ProcessSample>('ProcessSample')({
	app: AppId,
	processes: Model.JsonFromString(ProcessTracks),
	time: MachineSample.fields.time
}) {
	static readonly table = 'process_samples'
}

export class ProcessTotal extends Model.Class<ProcessTotal>('ProcessTotal')({
	...ProcessLabel.fields,
	cpu: Schema.Finite,
	memory: Schema.Finite,
	readings: Schema.Int,
	time: ProcessSample.fields.time,
	unread: Schema.Int
}) {}

export class ProcessHour extends Model.Class<ProcessHour>('ProcessHour')({
	...ProcessTotal.fields,
	app: AppId,
	hour: Schema.Int
}) {
	static readonly table = 'process_hours'
}

// What the history reads or writes, each failing on its own.
export type MetricSource = typeof MetricSource.Type
export const MetricSource = Schema.Literals(['apps', 'appStorage', 'disks', 'sample', 'save'])
