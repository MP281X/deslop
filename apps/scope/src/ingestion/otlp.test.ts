import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct} from 'effect'

import {LogsRequest, TracesRequest} from './contract.ts'
import {logsOf, spansOf} from './otlp.ts'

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
		name: 'work',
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
			span({attributes, kind: 2, name: 'GET', spanId: '2222222222222222'}),
			// A handshake asked of an app that serves none.
			span({attributes, kind: 2, name: 'GET /mcp', spanId: '3333333333333333'})
		]),
		RECEIVED
	)
	assert.deepStrictEqual(Array.map(rows.spans, Struct.get('name')), [
		'GET /api/notes',
		'GET (no route)',
		'GET (no route)'
	])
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
	const logs = logsOf(
		Schema.decodeSync(LogsRequest)({
			resourceLogs: [{scopeLogs: [{logRecords: [{body, severityNumber: 9, timeUnixNano: '0'}]}]}]
		}),
		RECEIVED
	)
	assert.deepStrictEqual(Array.map(logs, Struct.get('message')), ['message signed in by'])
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

it('drops a record it cannot read and keeps the rest of the export', () => {
	const good = {severityNumber: 9, timeUnixNano: '0'}
	const rows = spansOf(exported('trips', [span({parentSpanId: 'abc'}), span({name: 'kept'})]), RECEIVED)
	assert.deepStrictEqual(Array.map(rows.spans, Struct.get('name')), ['kept'])
	const logs = Schema.decodeSync(LogsRequest)({
		resourceLogs: [{scopeLogs: [{logRecords: [{...good, severityNumber: 25}, good]}]}]
	})
	assert.lengthOf(logsOf(logs, RECEIVED), 1)
	assert.lengthOf(spansOf(exported('trips', [span({spanId: 'abc'})]), RECEIVED).spans, 0)
})
