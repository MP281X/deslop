import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Option, Schema, Struct} from 'effect'

import {TelemetryError} from '@deslop/runtime/shared/activity'

import {LogsRequest, Nano, TracesRequest} from './contract.ts'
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

// A span that ended on these errors.
function ended(...messages: readonly string[]) {
	return {
		events: Array.map(messages, stringValue => ({
			attributes: [{key: 'exception.message', value: {stringValue}}],
			name: 'exception',
			timeUnixNano: '0'
		})),
		status: {code: 2, message: messages[0]}
	}
}

it('passes a subscription whose connection dropped, with the words it ended on, and fails any other', () => {
	const stream = {key: 'rpc.stream', value: {boolValue: true}}
	const rows = spansOf(
		exported(
			'stash-ios',
			Array.map(
				[
					{...ended('SocketCloseError: 1006'), attributes: [stream]},
					{...ended('SocketReadError: An error occurred during Read'), attributes: [stream]},
					ended('SocketCloseError: 1006'),
					{...ended('Broken'), attributes: [stream]},
					// Something else broke before the connection did.
					{...ended('SocketCloseError: 1006', 'Broken'), attributes: [stream]},
					{...ended('SocketOpenError: timeout waiting for "open"'), attributes: [stream]},
					{...ended('SocketCloseError: 4408: No answer within 1m'), attributes: [stream]}
				],
				(fields, index) => span({...fields, spanId: `${index}00000000000000f`})
			)
		),
		RECEIVED
	)
	assert.isTrue(Array.every(rows.spans, row => Option.isSome(row.error)))
	assert.deepStrictEqual(Array.map(rows.spans, Struct.get('status')), [
		'ok',
		'ok',
		'failed',
		'failed',
		'failed',
		'failed',
		'failed'
	])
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
