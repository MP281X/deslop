import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {AppName, Attributes, TelemetryError} from '#telemetry/contract.ts'

// The stored series number of a kind: 0 sum (a counter), 1 gauge, 2 histogram.
export type MetricKindNumber = typeof MetricKindNumber.Type
export const MetricKindNumber = Schema.Literals([0, 1, 2])

// OTLP aggregation temporality: 1 delta (change since previous export), 2 cumulative (since start).
export type MetricTemporality = typeof MetricTemporality.Type
export const MetricTemporality = Schema.Literals([1, 2])

// A metric series is one sender's name, label set, kind and temporality; its points follow its temporality.
export class StoredMetric extends Model.Class<StoredMetric>('StoredMetric')({
	attributes: Model.JsonFromString(Attributes),
	id: Schema.Int,
	// Whether Auth identified any sender of this definition; an identified export's definition outranks an anonymous one.
	identified: Model.BooleanSqlite,
	kind: MetricKindNumber,
	monotonic: Model.BooleanSqlite,
	name: Schema.String,
	resource: Schema.Int,
	temporality: MetricTemporality,
	// An absent unit is stored as ''.
	unit: Schema.String
}) {
	static readonly table = 'metrics'
}

// One OTLP data point of a series: its time, and the state it reported then.
export class StoredMetricPoint extends Model.Class<StoredMetricPoint>('StoredMetricPoint')({
	bounds: Model.JsonFromString(Schema.Array(Schema.Finite)),
	buckets: Model.JsonFromString(Schema.Array(Schema.Finite)),
	// A histogram's observations and their total, least and greatest.
	count: Model.FieldOption(Schema.Finite),
	id: Schema.Int,
	// Whether Auth identified the point's sender; an identified point replaces an anonymous one at the same time, never the reverse.
	identified: Model.BooleanSqlite,
	max: Model.FieldOption(Schema.Finite),
	metric: Schema.Int,
	min: Model.FieldOption(Schema.Finite),
	sum: Model.FieldOption(Schema.Finite),
	time: DateTimeUtcFromFiniteMillis,
	// A sum's or gauge's cumulative value.
	value: Model.FieldOption(Schema.Finite)
}) {
	static readonly table = 'metric_points'
}

// One metric of one app as the list shows it: a counter's delta over the range, a gauge's latest value, or a histogram's p95.
export type MetricKind = typeof MetricKind.Type
export const MetricKind = Schema.Literals(['counter', 'gauge', 'histogram'])

export type MetricSummary = typeof MetricSummary.Type
export const MetricSummary = Schema.Struct({
	app: AppName,
	// Whether a series carries an outcome other than ok, which the list puts first.
	failing: Schema.Boolean,
	kind: MetricKind,
	monotonic: Schema.Boolean,
	name: Schema.String,
	// How many label sets of the sender report it.
	series: Schema.Int,
	unit: Schema.String,
	value: Schema.Finite
})

export type MetricList = typeof MetricList.Type
export const MetricList = Schema.Struct({metrics: Schema.Array(MetricSummary)})

export type MetricQuery = typeof MetricQuery.Type
export const MetricQuery = Schema.Struct({app: AppName, name: Schema.NonEmptyString, range: TimeFrame})

// One slot of a metric's chart: the slot's number from the epoch, and what it held.
export type MetricPoint = typeof MetricPoint.Type
export const MetricPoint = Schema.Struct({at: Schema.Int, value: Schema.Finite})

// One series' figure under a label value, such as one method's p95.
export type MetricLabelValue = typeof MetricLabelValue.Type
export const MetricLabelValue = Schema.Struct({
	// The observations the figure rests on, when the kind has them.
	count: Schema.Int,
	failing: Schema.Boolean,
	figure: Schema.Finite,
	value: Schema.String
})

export type MetricLabel = typeof MetricLabel.Type
export const MetricLabel = Schema.Struct({key: Schema.String, values: Schema.Array(MetricLabelValue)})

export type MetricDetail = typeof MetricDetail.Type
export const MetricDetail = Schema.Struct({
	app: AppName,
	// The observations of a histogram, else the points read.
	count: Schema.Int,
	// The slot the range starts in and one slot's length in milliseconds; `points` runs from it to the current slot.
	first: Schema.Int,
	kind: MetricKind,
	labels: Schema.Array(MetricLabel),
	// The newest value of a counter or gauge; a histogram's greatest observation.
	latest: Schema.Finite,
	max: Schema.Finite,
	min: Schema.Finite,
	monotonic: Schema.Boolean,
	name: Schema.String,
	p50: Schema.Finite,
	p95: Schema.Finite,
	points: Schema.Array(MetricPoint),
	slot: Schema.Finite,
	// A counter's delta or a histogram's sum over the range.
	total: Schema.Finite,
	unit: Schema.String
})

export const MetricRpcs = RpcGroup.make(
	Rpc.make('metrics.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: MetricList}),
	Rpc.make('metrics.read', {error: TelemetryError, payload: MetricQuery, stream: true, success: MetricDetail})
).middleware(RpcMember)
