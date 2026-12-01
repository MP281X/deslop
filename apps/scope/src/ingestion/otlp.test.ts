import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Option, Schema} from 'effect'

import {ExportedSpan, LogsRequest, Nano, TracesRequest} from './contract.ts'
import {admittedSender, logGroups, senderOf, spansOf} from './otlp.ts'

import {TelemetryError} from '#telemetry/contract.ts'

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
		'identified',
		RECEIVED
	)
	assert.deepStrictEqual(
		Array.map(rows.spans, row => row.name),
		['GET /api/notes', 'GET (no route)']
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
		'identified',
		RECEIVED
	)
	assert.deepStrictEqual(
		Array.map(rows.spans, row => row.status),
		['denied', 'denied', 'failed']
	)
})

it('admits a repository name only from GitHub, and shows an anonymous ci runtime as unknown', () => {
	const repository = senderOf(
		Option.some({attributes: Option.some([{key: 'service.name', value: {stringValue: 'MP281X/deslop'}}])})
	)
	assert.isTrue(Option.isNone(admittedSender(repository, 'identified')))
	assert.isTrue(Option.isSome(admittedSender(repository, 'github')))
	assert.deepStrictEqual(
		Option.map(admittedSender({...senderOf(Option.none()), runtime: 'ci'}, 'anonymous'), sender => sender.runtime),
		Option.some('unknown')
	)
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
	'rejects fractional and lossy nanoseconds, and non-integer enum spellings',
	Effect.fnUntraced(function* () {
		for (const time of [0.5, 9_007_199_254_740_992, 'not a timestamp']) {
			assert.strictEqual((yield* Effect.flip(Schema.decodeEffect(Nano)(time)))._tag, 'SchemaError')
		}
		assert.strictEqual(
			(yield* Effect.flip(Schema.decodeEffect(ExportedSpan)(span({kind: 'SPAN_KIND_SERVER'}))))._tag,
			'SchemaError'
		)
	})
)

it.effect(
	'keeps storage diagnostics off the telemetry wire',
	Effect.fnUntraced(function* () {
		const error = TelemetryError.make({cause: 'private database diagnostic', message: 'Unavailable'})
		const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(TelemetryError))(error)
		assert.strictEqual(error.cause, 'private database diagnostic')
		assert.strictEqual(encoded, '{"_tag":"TelemetryError","message":"Unavailable"}')
	})
)

it('decodes span siblings independently and only keeps valid records for projection', () => {
	const rows = spansOf(
		exported('scope-server', [span({name: 'kept'}), span({spanId: 'bad'}), span({startTimeUnixNano: -1})]),
		'identified',
		RECEIVED
	)
	assert.deepStrictEqual(rows.rejected, {malformed: 2, reserved: 0})
	assert.deepStrictEqual(
		Array.map(rows.spans, item => item.name),
		['kept']
	)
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
			Array.flatMap(batch.groups, group => Array.map(group.records, log => log.severityNumber)),
			[Option.some(9), Option.none()]
		)
		assert.strictEqual(
			(yield* Effect.flip(Schema.decodeUnknownEffect(LogsRequest)({resourceLogs: 'not an array'})))._tag,
			'SchemaError'
		)
	})
)
