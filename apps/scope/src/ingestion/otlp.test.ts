import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashSet, Option, Schema, String, Struct} from 'effect'

import {LogsWire, TracesWire} from './contract.ts'
import type {Origin} from './contract.ts'
import {logsOf, spansOf as recordsOf} from './otlp.ts'
import {rescue, sample as sampled} from './sampling.ts'

const RECEIVED = DateTime.makeUnsafe(3_600_000)

function sample(
	previous: Parameters<typeof sampled>[0],
	records: Parameters<typeof sampled>[1],
	origin: Origin,
	watched: Parameters<typeof sampled>[3]['watched'] = {}
) {
	return sampled(previous, records, origin, {stored: HashSet.empty(), watched})
}

function spansOf(...args: Parameters<typeof recordsOf>) {
	return Array.map(recordsOf(...args), Struct.get('span'))
}

function exported(service: string, spans: readonly unknown[]) {
	return Schema.decodeUnknownSync(TracesWire)({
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
	assert.deepStrictEqual(Array.map(rows, Struct.get('name')), ['GET /api/notes', 'GET (no route)', 'GET (no route)'])
})

it('keeps no credential or person in a name or in the words of a structured log line', () => {
	const named = spansOf(
		exported('stash-server', [
			span({name: 'fetch token=sample'}),
			span({name: 'GET /users/alice?tab=stars', spanId: '2222222222222222'})
		]),
		RECEIVED
	)
	assert.deepStrictEqual(Array.map(named, Struct.get('name')), ['fetch [private]', 'GET /users/:user'])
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
		Schema.decodeSync(LogsWire)({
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

it('keeps only the diagnosis in span and log attributes, exceptions and text', () => {
	const message =
		'retry https://example.test/next?key=hidden 203.0.113.8 [2001:db8::1] ::ffff:203.0.113.8 next?key=hidden'
	const fields = [
		{key: 'client.address', value: {stringValue: 'hidden'}},
		{key: 'user_agent.original', value: {stringValue: 'hidden'}},
		{key: 'url.query', value: {stringValue: 'hidden'}}
	]
	const body = {kvlistValue: {values: [...fields, {key: 'message', value: {stringValue: message}}]}}
	const attributes = [
		...fields,
		{key: 'nested', value: body},
		{key: 'gen_ai.usage.input_tokens', value: {intValue: '12'}}
	]
	const [row] = spansOf(exported('deploy-server', [span({...ended(message), attributes})]), RECEIVED)
	const [log] = logsOf(
		Schema.decodeSync(LogsWire)({
			resourceLogs: [{scopeLogs: [{logRecords: [{attributes, body, severityNumber: 9, timeUnixNano: '0'}]}]}]
		}),
		RECEIVED
	)
	const safe = 'retry https://example.test/next [private] [[private]] [private] next'
	assert.deepStrictEqual(row?.error, Option.some(safe))
	assert.deepStrictEqual(row?.exception, Option.some(safe))
	assert.strictEqual(log?.message, `message ${safe}`)
	assert.deepStrictEqual(row?.attributes, {
		'gen_ai.usage.input_tokens': 12,
		nested: {kvlistValue: {values: [{}, {}, {}, {key: 'message', value: {stringValue: safe}}]}}
	})
	assert.deepStrictEqual(log?.attributes, row?.attributes)
})

it('keeps searchable diagnostic words, HTTP status and route around a private field', () => {
	const [row] = spansOf(
		exported('gateway-server', [
			span({
				...ended('StatusCode error (404 POST https://upstream.example/mcp?token=hidden)'),
				attributes: [
					{key: 'browser_name', value: {stringValue: 'hidden'}},
					{key: 'http.referer', value: {stringValue: 'hidden'}},
					{
						key: 'note',
						value: {stringValue: 'std::bad_alloc client_203.0.113.4 browser=Safari/17 status=502 route=/notes'}
					},
					{key: 'detail', value: {stringValue: '{"url":"https://example.test/a?x=hidden","status":500}'}}
				]
			})
		]),
		RECEIVED
	)
	assert.deepStrictEqual(row?.error, Option.some('StatusCode error (404 POST https://upstream.example/mcp)'))
	assert.deepStrictEqual(row?.attributes, {
		detail: '{"url":"https://example.test/a","status":500}',
		note: 'std::bad_alloc client_[private] [private] status=502 route=/notes'
	})
})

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
	assert.isTrue(Array.every(rows, row => Option.isSome(row.error)))
	assert.deepStrictEqual(Array.map(rows, Struct.get('status')), [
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
	assert.deepStrictEqual(Array.map(rows, Struct.get('status')), ['denied', 'denied', 'failed'])
})

it('drops a record it cannot read and keeps the rest of the export', () => {
	const good = {severityNumber: 9, timeUnixNano: '0'}
	const rows = spansOf(exported('trips', [span({parentSpanId: 'abc'}), span({name: 'kept'})]), RECEIVED)
	assert.deepStrictEqual(Array.map(rows, Struct.get('name')), ['kept'])
	const logs = Schema.decodeSync(LogsWire)({
		resourceLogs: [{scopeLogs: [{logRecords: [{...good, severityNumber: 25}, good]}]}]
	})
	assert.lengthOf(logsOf(logs, RECEIVED), 1)
	assert.lengthOf(spansOf(exported('trips', [span({spanId: 'abc'})]), RECEIVED), 0)
})

it('filters idle server work without treating streams as slow or handled client errors as refusals', () => {
	const stream = {key: 'rpc.stream', value: {boolValue: true}}
	const refused = {key: 'http.response.status_code', value: {intValue: 403}}
	const rpc = {key: 'rpc.status_code', value: {stringValue: '-32602'}}
	const changed = {key: 'changed', value: {boolValue: true}}
	const slow = {endTimeUnixNano: '1000000001'}
	const call = {key: 'mcp.method.name', value: {stringValue: 'tools/call'}}
	const request = {kind: 2, name: 'POST /mcp'}
	const rows = Array.map(
		[
			{...request},
			{...request, attributes: [refused]},
			{...request, attributes: [rpc]},
			{...request, attributes: [stream, rpc], ...slow},
			{...request, attributes: [call]},
			{kind: 2, name: 'GET /notes'},
			{name: 'Server.start'},
			{name: 'Server.start', ...slow},
			{attributes: [changed], name: 'Server.start'},
			{name: 'Server.start', status: {code: 2}},
			{attributes: [refused], kind: 3}
		],
		(fields, index) => span({...fields, traceId: String.padStart(index.toString(16), 32, '0')})
	)
	function kept(service: string) {
		return Array.map(sample([], recordsOf(exported(service, rows), RECEIVED), 'identified').saved, step =>
			String.slice(step.span.traceId, -1)
		)
	}
	assert.deepStrictEqual(kept('stash-server'), ['1', '2', '4', '5', '7', '8', '9', 'a'])
	assert.deepStrictEqual(kept('scope-server'), ['1', '2', '7', '8', '9'])
})

it('separates server decisions from the screen and follows a round across services in either order', () => {
	const child = span({kind: 2, name: 'GET /sessions', parentSpanId: '2222222222222222'})
	const round = span({attributes: [{key: 'server.round', value: {boolValue: true}}], spanId: '2222222222222222'})
	const remote = recordsOf(exported('gateway-server', [child]), RECEIVED)
	const caller = recordsOf(exported('stash-server', [round]), RECEIVED)
	for (const pair of [
		[remote, caller],
		[caller, remote]
	] as const) {
		const start = sample([], pair[0], 'anonymous')
		assert.isEmpty(start.saved)
		assert.isEmpty(sample(start.next, pair[1], 'identified').saved)
	}
	const rpc = span({...child, attributes: [{key: 'rpc.system.name', value: {stringValue: 'effect_rpc'}}]})
	const screen = recordsOf(exported('scope-client', [span({spanId: '2222222222222222'})]), RECEIVED)
	const server = recordsOf(exported('scope-server', [rpc]), RECEIVED)
	assert.deepStrictEqual(
		Array.map(sample([], [...server, ...screen], 'identified').saved, step => step.span.service),
		['scope-client']
	)
})

it('keeps the runs that count for a route that failed, however quiet, and no other', () => {
	const round = {attributes: [{key: 'server.round', value: {boolValue: true}}], name: 'Notes.sync'}
	const records = recordsOf(
		exported('stash-server', [
			span(round),
			span({...round, endTimeUnixNano: '2000000000', startTimeUnixNano: '2000000000', traceId: String.repeat('b', 32)}),
			span({...round, name: 'Notes.clean', traceId: String.repeat('c', 32)})
		]),
		RECEIVED
	)
	const watched = {'stash-server:unknown:Notes.sync': 1000}
	const first = sample([], records, 'identified', watched)
	assert.deepStrictEqual(
		Array.map(first.saved, step => step.span.traceId),
		[records[0]?.span.traceId]
	)
	// A later failure has more of them count.
	const later = rescue(first.next, {'stash-server:unknown:Notes.sync': 2000})
	assert.deepStrictEqual(
		Array.map(later.saved, step => step.span.traceId),
		[String.repeat('b', 32)]
	)
	assert.lengthOf(later.next, 1)
})

it('drops the quiet end of a line held open', () => {
	const records = recordsOf(exported('stash-server', [span({name: 'HeldOpen.line'})]), RECEIVED)
	assert.isEmpty(sample([], records, 'identified').saved)
})
