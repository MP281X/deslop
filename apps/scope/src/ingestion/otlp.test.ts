import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Option, Schema, Struct} from 'effect'

import {TelemetryError} from '@deslop/runtime/shared/activity'

import {LogsRequest, MetricsRequest, Nano, TracesRequest} from './contract.ts'
import {metricsOf} from './metric-parsing.ts'
import {logGroups, logOf, logTimeOf, senderOf, spansOf} from './otlp.ts'

import {LogId} from '#telemetry/contract.ts'

const RECEIVED = DateTime.makeUnsafe(3_600_000)

function exported(service: string, spans: readonly unknown[]) {
	return Schema.decodeUnknownSync(TracesRequest)({
		resourceSpans: [
			{resource: {attributes: [{key: 'service.name', value: {stringValue: service}}]}, scopeSpans: [{spans}]}
		]
	})
}

function span(fields: Record<string, unknown>) {
	return {
		endTimeUnixNano: '10000000',
		spanId: '1111111111111111',
		startTimeUnixNano: '0',
		traceId: '1234567890abcdef1234567890abcdef',
		...fields
	}
}

it('names an HTTP server span by its route, and an unrouted one apart from every path', () => {
	const attributes = [{key: 'http.request.method', value: {stringValue: 'GET'}}]
	const rows = spansOf(
		exported('stash-server', [
			span({attributes: [...attributes, {key: 'http.route', value: {stringValue: '/api/notes'}}], name: 'GET'}),
			span({attributes, kind: 2, name: 'GET', spanId: '2222222222222222'})
		]),
		RECEIVED
	)
	assert.deepStrictEqual(Array.map(rows.spans, Struct.get('name')), ['GET /api/notes', 'GET (no route)'])
})

it('keeps no credential or person in a name or in the words of a structured log line', () => {
	const named = spansOf(
		exported('stash-server', [
			span({name: 'fetch token=sample'}),
			span({name: 'GET /users/alice?tab=stars', spanId: '2222222222222222'})
		]),
		RECEIVED
	)
	assert.deepStrictEqual(Array.map(named.spans, Struct.get('name')), ['fetch [private]', 'GET /users/:user'])
	const body = {
		kvlistValue: {
			values: [
				{key: 'message', value: {stringValue: 'signed in'}},
				{key: 'token', value: {stringValue: 'sample-key'}},
				{key: 'by', value: {kvlistValue: {values: [{key: 'user.name', value: {stringValue: 'alice'}}]}}}
			]
		}
	}
	const lines = logGroups(
		Schema.decodeSync(LogsRequest)({resourceLogs: [{scopeLogs: [{logRecords: [{body, timeUnixNano: '0'}]}]}]})
	)
	const log = Option.getOrThrow(Array.head(lines.groups[0]?.records ?? []))
	assert.strictEqual(
		logOf(senderOf(Option.none()), log, LogId.make(1), RECEIVED, Duration.zero).message,
		'message signed in by'
	)
})

it('calls a failed span denied when every exception is an AuthError or the response is a 401', () => {
	const failed = {status: {code: 2}}
	const rows = spansOf(
		exported('stash-server', [
			span({
				...failed,
				events: [
					{
						attributes: [{key: 'exception.type', value: {stringValue: 'AuthError'}}],
						name: 'exception',
						timeUnixNano: '1'
					}
				],
				spanId: '2222222222222222'
			}),
			span({
				...failed,
				attributes: [{key: 'http.response.status_code', value: {intValue: 401}}],
				spanId: '3333333333333333'
			}),
			span({
				...failed,
				events: [
					{attributes: [{key: 'exception.type', value: {stringValue: 'Boom'}}], name: 'exception', timeUnixNano: '1'}
				]
			})
		]),
		RECEIVED
	)
	assert.deepStrictEqual(Array.map(rows.spans, Struct.get('status')), ['denied', 'denied', 'failed'])
})

it.effect(
	'reads integer timestamps exactly and encodes both OTLP spellings as the same decimal',
	Effect.fnUntraced(function* () {
		const numeric = yield* Schema.decodeEffect(Nano)(9_007_199_254_740_991)
		const decimal = yield* Schema.decodeEffect(Nano)('9007199254740991')
		assert.strictEqual(Duration.toNanosUnsafe(numeric), 9_007_199_254_740_991n)
		assert.strictEqual(yield* Schema.encodeEffect(Nano)(numeric), yield* Schema.encodeEffect(Nano)(decimal))
		assert.strictEqual(yield* Schema.encodeEffect(Nano)(numeric), '9007199254740991')
	})
)

it.effect(
	'keeps storage diagnostics off the telemetry wire',
	Effect.fnUntraced(function* () {
		const error = TelemetryError.make({cause: Option.some('private database diagnostic'), message: 'Unavailable'})
		const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(TelemetryError))(error)
		assert.deepStrictEqual(error.cause, Option.some('private database diagnostic'))
		assert.strictEqual(encoded, '{"_tag":"TelemetryError","message":"Unavailable"}')
	})
)

it('decodes span siblings independently and only keeps valid records for projection', () => {
	const rows = spansOf(
		exported('scope-server', [span({name: 'kept'}), span({spanId: 'bad'}), span({startTimeUnixNano: -1})]),
		RECEIVED
	)
	assert.deepStrictEqual(rows.rejected, {malformed: 2})
	assert.deepStrictEqual(Array.map(rows.spans, Struct.get('name')), ['kept'])
})

it.effect(
	'decodes log siblings independently without dropping the other scopes of a sender',
	Effect.fnUntraced(function* () {
		const batch = logGroups(
			yield* Schema.decodeUnknownEffect(LogsRequest)({
				resourceLogs: [{scopeLogs: [{logRecords: [{severityNumber: 9}, {severityNumber: 'bad'}]}, {logRecords: [{}]}]}]
			})
		)
		assert.strictEqual(batch.malformed, 1)
		assert.deepStrictEqual(
			Array.flatMap(batch.groups, group => Array.map(group.records, Struct.get('severityNumber'))),
			[Option.some(9), Option.none()]
		)
		assert.strictEqual(
			(yield* Effect.flip(Schema.decodeUnknownEffect(LogsRequest)({resourceLogs: 'not an array'})))._tag,
			'SchemaError'
		)
	})
)

it('rejects a metric point that is not a number and keeps its siblings, a literal zero included', () => {
	const point = {timeUnixNano: '3600000000000'}
	const rows = metricsOf(
		Schema.decodeSync(MetricsRequest)({
			resourceMetrics: [
				{
					scopeMetrics: [
						{
							metrics: [
								{
									gauge: {
										dataPoints: [
											{...point, asDouble: 'missing'},
											{...point, asInt: '0', attributes: [{key: 'kept', value: {stringValue: 'int'}}]},
											{...point, asDouble: 0, attributes: [{key: 'kept', value: {stringValue: 'double'}}]},
											{...point, asInt: ''},
											point
										]
									},
									name: 'gauge'
								},
								{
									histogram: {
										aggregationTemporality: 1,
										dataPoints: [
											{...point, bucketCounts: ['1', 'x'], count: '1', explicitBounds: [5]},
											{...point, bucketCounts: ['1', '2'], count: '3', explicitBounds: [5]}
										]
									},
									name: 'histogram'
								}
							]
						}
					]
				}
			]
		}),
		RECEIVED
	)
	assert.deepStrictEqual(rows.rejected, {malformed: 4})
	assert.deepStrictEqual(
		Array.flatMap(rows.metrics, metric => Array.map(metric.points, item => [metric.name, item.value, item.buckets])),
		[
			['gauge', Option.some(0), []],
			['gauge', Option.some(0), []],
			['histogram', Option.none(), [1, 2]]
		]
	)
})

// One sender's export of the given metrics, decoded as the receiver decodes it.
function metricExport(metrics: readonly unknown[]) {
	return metricsOf(Schema.decodeUnknownSync(MetricsRequest)({resourceMetrics: [{scopeMetrics: [{metrics}]}]}), RECEIVED)
}

it('groups a label set in either order and keeps distinct value types apart', () => {
	const method = {key: 'method', value: {stringValue: 'GET'}}
	const code = {key: 'code', value: {intValue: '200'}}
	const rows = metricExport([
		{
			gauge: {
				dataPoints: [
					{asInt: '1', attributes: [method, code], timeUnixNano: '1000000'},
					{asInt: '2', attributes: [code, method], timeUnixNano: '2000000'},
					{asInt: '3', attributes: [method, {key: 'code', value: {stringValue: '200'}}], timeUnixNano: '3000000'}
				]
			},
			name: 'active'
		}
	])
	assert.deepStrictEqual(
		Array.map(rows.metrics, metric => Array.map(metric.points, Struct.get('time'))),
		[[1, 2], [3]]
	)
})

it('rejects a histogram point whose buckets do not describe its count, and keeps its well-formed siblings', () => {
	const point = {timeUnixNano: '3600000000000'}
	const rows = metricExport([
		{
			histogram: {
				aggregationTemporality: 1,
				dataPoints: [
					{...point, bucketCounts: [1, 1, 0], count: 2, explicitBounds: [10, 5]},
					{...point, bucketCounts: [1, 1], count: 2, explicitBounds: [5, 10]},
					{...point, bucketCounts: [1, 1], count: 3, explicitBounds: [5]},
					{...point, bucketCounts: [], count: 2, explicitBounds: [5]},
					{...point, bucketCounts: [-1, 3], count: 2, explicitBounds: [5]},
					{...point, bucketCounts: [1, 1], count: 2, explicitBounds: [5], max: 1, min: 9},
					{bucketCounts: [1, 1], count: 2, explicitBounds: [5], timeUnixNano: '0'},
					{...point, bucketCounts: [1, 1], count: 2, explicitBounds: [5]},
					{...point, sum: 4}
				]
			},
			name: 'latency'
		}
	])
	assert.deepStrictEqual(rows.rejected, {malformed: 7})
	assert.deepStrictEqual(
		Array.flatMap(rows.metrics, metric => Array.map(metric.points, item => [item.buckets, item.count, item.max])),
		[
			[[1, 1], Option.some(2), Option.none()],
			[[], Option.some(0), Option.none()]
		]
	)
})

it('rejects a metric with several kinds, one Scope does not read, or no temporality, and a point with two values', () => {
	const point = {asInt: 1, timeUnixNano: '3600000000000'}
	const rows = metricExport([
		{gauge: {dataPoints: [point]}, name: 'two', sum: {aggregationTemporality: 2, dataPoints: [point]}},
		{name: 'summary', summary: {dataPoints: []}},
		{exponentialHistogram: {aggregationTemporality: 1, dataPoints: []}, name: 'exponential'},
		{name: 'nothing'},
		{name: 'unspecified', sum: {aggregationTemporality: 0, dataPoints: [point]}},
		{name: 'unset', sum: {dataPoints: [point]}},
		{gauge: {dataPoints: [{...point, asDouble: 2}, point]}, name: 'kept'}
	])
	assert.deepStrictEqual(rows.rejected, {malformed: 7})
	assert.deepStrictEqual(
		Array.map(rows.metrics, metric => [metric.name, metric.kind, metric.points.length]),
		[['kept', 'gauge', 1]]
	)
})

it('reads a sum without isMonotonic as OTLP does, non-monotone, under its own temporality', () => {
	const rows = metricExport([
		{name: 'queue', sum: {aggregationTemporality: 1, dataPoints: [{asInt: '-3', timeUnixNano: '3600000000000'}]}}
	])
	assert.deepStrictEqual(
		Array.map(rows.metrics, metric => [
			metric.kind,
			metric.monotonic,
			metric.temporality,
			Array.map(metric.points, Struct.get('value'))
		]),
		[['counter', false, 1, [Option.some(-3)]]]
	)
})

it.effect(
	'reads an OTLP zero time or severity as unset, and rejects a severity off the scale',
	Effect.fnUntraced(function* () {
		const batch = logGroups(
			yield* Schema.decodeEffect(LogsRequest)({
				resourceLogs: [
					{
						scopeLogs: [
							{
								logRecords: [
									{observedTimeUnixNano: '5', severityNumber: 0, severityText: 'WARN', timeUnixNano: '0'},
									{severityNumber: 25}
								]
							}
						]
					}
				]
			})
		)
		assert.strictEqual(batch.malformed, 1)
		const log = Option.getOrThrow(Array.head(Array.flatMap(batch.groups, Struct.get('records'))))
		assert.deepStrictEqual(
			[log.timeUnixNano, log.severityNumber, Option.map(logTimeOf(log), Duration.toNanosUnsafe)],
			[Option.none(), Option.none(), Option.some(5n)]
		)
		assert.strictEqual(logOf(senderOf(Option.none()), log, LogId.make(1), RECEIVED, Duration.zero).severity, 13)
	})
)
