import {Array, Order, Predicate, Record, Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AppName, TelemetryError} from '@deslop/runtime/shared/activity'
import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {Attributes} from '#telemetry/contract.ts'

// The stored series number of a kind: 0 sum (a counter), 1 gauge, 2 histogram.
export type MetricKindNumber = typeof MetricKindNumber.Type
export const MetricKindNumber = Schema.Literals([0, 1, 2])

// OTLP aggregation temporality: 1 delta (change since previous export), 2 cumulative (since start).
export type MetricTemporality = typeof MetricTemporality.Type
export const MetricTemporality = Schema.Literals([1, 2])

// SQLite compares the encoded labels as text. Use the same key for an export, a stored series and a gauge across runs.
export class MetricAttributes extends Schema.Opaque<MetricAttributes, {readonly brand: unique symbol}>()(Attributes) {
	// OTLP also permits nested maps. The JSON replacer visits each object and leaves ordered arrays alone.
	static readonly json = Schema.fromJsonString(this, {
		replacer: (_key: string, value: Schema.Json) =>
			Predicate.isObject(value)
				? pipe(
						value,
						Record.toEntries,
						Array.sortWith(entry => entry[0], Order.String),
						Record.fromEntries
					)
				: value
	})

	static seriesKey(attributes: Attributes) {
		// oxlint-disable-next-line effecttsgo/schema-sync -- Grouping uses the exact SQLite encoding of decoded JSON labels as a synchronous key.
		return Schema.encodeSync(MetricAttributes.json)(MetricAttributes.make(attributes))
	}
}

// A metric series is one sender's name, label set, kind and temporality; its points follow its temporality.
export class StoredMetric extends Model.Class<StoredMetric>('StoredMetric')({
	attributes: Model.JsonFromString(MetricAttributes),
	id: Schema.Int,
	// Whether Gateway identified any sender of this definition; an identified export's definition outranks an anonymous one.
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
	// Whether Gateway identified the point's sender; an identified point replaces an anonymous one at the same time, never the reverse.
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

// A figure as far as the points bound it: the value, or with `atLeast` no less than it and nothing bounding it above, such as a p95 past a histogram's last bound whose sender reported no greatest observation.
export class MetricFigure extends Schema.Class<MetricFigure, {readonly brand: unique symbol}>('scope/MetricFigure')({
	atLeast: Schema.Boolean,
	value: Schema.Finite
}) {}

export class MetricSummary extends Schema.Class<MetricSummary, {readonly brand: unique symbol}>('scope/MetricSummary')({
	app: AppName,
	// Whether a series carries an outcome other than ok, which the list puts first.
	failing: Schema.Boolean,
	kind: MetricKind,
	monotonic: Schema.Boolean,
	name: Schema.String,
	// How many label sets of the sender report it.
	series: Schema.Int,
	unit: Schema.String,
	// Absent when the range bounds nothing: a gauge without a current reading, a histogram whose buckets say nothing.
	value: Schema.OptionFromOptionalKey(MetricFigure)
}) {}

export class MetricList extends Schema.Class<MetricList, {readonly brand: unique symbol}>('scope/MetricList')({
	metrics: Schema.Array(MetricSummary)
}) {}

export class MetricQuery extends Schema.Class<MetricQuery, {readonly brand: unique symbol}>('scope/MetricQuery')({
	app: AppName,
	name: Schema.NonEmptyString,
	range: TimeFrame
}) {}

// One slot of a metric's chart: the slot's number from the epoch, and what it held. A histogram's slot holds its p95, the least it can be when nothing bounds it above, and 0 when its buckets say nothing.
export class MetricPoint extends Schema.Class<MetricPoint, {readonly brand: unique symbol}>('scope/MetricPoint')({
	at: Schema.Int,
	value: Schema.Finite
}) {}

// One series' figure under a label value, such as one method's p95.
export class MetricLabelValue extends Schema.Class<MetricLabelValue, {readonly brand: unique symbol}>(
	'scope/MetricLabelValue'
)({
	// The observations the figure rests on, when the kind has them.
	count: Schema.Int,
	failing: Schema.Boolean,
	figure: Schema.OptionFromOptionalKey(MetricFigure),
	value: Schema.String
}) {}

export class MetricLabel extends Schema.Class<MetricLabel, {readonly brand: unique symbol}>('scope/MetricLabel')({
	key: Schema.String,
	values: Schema.Array(MetricLabelValue)
}) {}

export class MetricDetail extends Schema.Class<MetricDetail, {readonly brand: unique symbol}>('scope/MetricDetail')({
	app: AppName,
	// The observations of a histogram, else the points read.
	count: Schema.Int,
	// The slot the range starts in and one slot's length in milliseconds; `points` runs from it to the current slot.
	first: Schema.Int,
	kind: MetricKind,
	labels: Schema.Array(MetricLabel),
	// The newest value of a counter or gauge; a histogram has none.
	latest: Schema.OptionFromOptionalKey(Schema.Finite),
	// The range's extremes; a histogram's are absent when its senders left them out and its buckets cannot settle them.
	max: Schema.OptionFromOptionalKey(Schema.Finite),
	min: Schema.OptionFromOptionalKey(Schema.Finite),
	monotonic: Schema.Boolean,
	name: Schema.String,
	// A histogram's percentiles as its buckets bound them.
	p50: Schema.OptionFromOptionalKey(MetricFigure),
	p95: Schema.OptionFromOptionalKey(MetricFigure),
	points: Schema.Array(MetricPoint),
	slot: Schema.Finite,
	// A counter's delta or a histogram's sum over the range, absent when a histogram's sender left its sum out; a gauge's latest value.
	total: Schema.OptionFromOptionalKey(Schema.Finite),
	unit: Schema.String
}) {}

export const MetricRpcs = RpcGroup.make(
	Rpc.make('metrics.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: MetricList}),
	Rpc.make('metrics.read', {error: TelemetryError, payload: MetricQuery, stream: true, success: MetricDetail})
).middleware(RpcMember)
