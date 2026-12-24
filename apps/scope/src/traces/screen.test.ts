import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Function, HashSet, Option, String, Struct} from 'effect'

import {durationOf} from '@deslop/components/format'

import {milliseconds, spanLabel, spanStates, stepsOf, timelineOf} from './screen.ts'
import {outcomeOf} from './shared.ts'

import {ServiceName, SpanId, SpanLocator, TraceId, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {spanDetail} from '#telemetry/screen.ts'
import {brokenSpans} from '#telemetry/shared.ts'

function span(
	id: number,
	service: string,
	start: number,
	duration: number,
	parent: Option.Option<TraceSpan>,
	look: {readonly name?: string; readonly status?: TraceSpan['status']} = {}
) {
	const time = Duration.millis(duration)
	return TraceSpan.make({
		depth: Option.match(parent, {onNone: Function.constant(0), onSome: current => Number.increment(current.depth)}),
		duration: Option.some(time),
		durationMs: time,
		error: Option.none(),
		exception: Option.none(),
		name: look.name ?? `Span ${id}`,
		offsetMs: Duration.millis(start),
		parent: Option.map(parent, SpanLocator.of),
		run: Option.none(),
		runtime: 'unknown',
		service: ServiceName.make(service),
		spanId: SpanId.make(String.padStart(`${id}`, 16, '0')),
		start: DateTime.makeUnsafe(start),
		status: look.status ?? 'ok',
		traceId: TraceId.make('00000000000000000000000000000150'),
		version: Option.none()
	})
}

it('keeps parallel services and gaps on one clock in parent-first order', () => {
	const phone = span(1, '@deslop/stash-ios', 0, 1000, Option.none())
	const server = span(2, '@deslop/stash-server', 402, 4, Option.some(phone))
	const nested = span(3, '@deslop/stash-server', 403, 2, Option.some(server))
	const separate = span(4, '@deslop/stash-server', 408, 6, Option.some(phone))
	const spans = [phone, server, nested, span(5, '@deslop/gateway-server', 405, 10, Option.some(nested)), separate]
	const chart = timelineOf(spans, phone.durationMs)
	assert.deepStrictEqual(Array.map(chart, Struct.get('id')), Array.map(spans, SpanLocator.key))
	assert.deepStrictEqual(
		Array.map(chart, row => [row.left, row.fraction]),
		[
			[0, 1],
			[0.402, 0.004],
			[0.403, 0.002],
			[0.405, 0.01],
			[0.408, 0.006]
		]
	)
})

it('keeps every step inside the trace’s bounds, with instant and submillisecond spans', () => {
	const whole = span(1, 'stash-ios', 0, 8100, Option.none())
	const event = span(2, 'stash-ios', 8100, 0, Option.some(whole))
	const chart = timelineOf([whole, event], whole.durationMs)
	assert.deepStrictEqual(
		Array.map(chart, row => [row.left, row.fraction]),
		[
			[0, 1],
			[1, 0]
		]
	)
	const quick = span(3, 'stash-ios', 0, 0.3, Option.none())
	assert.strictEqual(timelineOf([quick], quick.durationMs)[0]?.fraction, 1)
})

it('keeps span identifiers out of expanded fields', () => {
	const row = span(1, 'stash-ios', 0, 10, Option.none())
	assert.deepStrictEqual(
		Array.map(
			spanDetail(row, {
				bytes: 100,
				extra: row.spanId,
				parent_span_id: 'abc',
				'span.id': row.spanId,
				spanId: '3333333333333333'
			}).fields,
			Struct.get('label')
		),
		['bytes']
	)
})

it('keeps credentials, dumps and what an address carries out of expanded fields', () => {
	const fields = spanDetail(span(1, 'stash-ios', 0, 10, Option.none()), {
		accessTokenString: 'demo-value',
		body: '{"token":"demo-value"}',
		'error.cause': 'Refused',
		'gen_ai.usage.input_tokens': 12,
		'http.request.header.authorization': 'demo-value',
		'http.target': '/feed?code=demo-value',
		note: 'one\ntwo',
		'server.address': 'https://demo:demo@example.com/feed?user=demo@example.com&key=demo-value#top',
		'url.full': 'https://example.com/users/demo-value?key=demo-value',
		'url.query': 'code=demo-value',
		'user.name': 'demo-value',
		userId: 'demo-value'
	}).fields
	assert.deepStrictEqual(Array.map(fields, Struct.pick(['full', 'label'])), [
		{full: '12', label: 'gen_ai.usage.input_tokens'},
		{full: '/feed', label: 'http.target'},
		{full: 'https://example.com/feed', label: 'server.address'},
		{full: 'https://example.com/users/:user', label: 'URL'}
	])
})

// A span a failure passed through, with the status line Effect leaves on it.
function failed(found: TraceSpan, error: string) {
	return TraceSpan.make({
		...Struct.pick(found, Struct.keys(TraceSpan.fields)),
		error: Option.some(error),
		status: 'failed'
	})
}

it('marks where a failure began and keeps shorter spans in the waterfall', () => {
	const status = 'StatusCode error (404 POST https://api.example.com/mcp)'
	const root = failed(span(1, '@deslop/gateway-server', 0, 1000, Option.none()), status)
	const upstream = failed(span(2, '@deslop/gateway-server', 10, 900, Option.some(root)), status)
	const request = failed(span(3, '@deslop/gateway-server', 20, 200, Option.some(upstream)), status)
	const passed = span(4, '@deslop/gateway-server', 300, 200, Option.some(upstream))
	const spans = [
		root,
		upstream,
		request,
		passed,
		...Array.makeBy(3, index => span(10 + index, '@deslop/gateway-server', 600, 0.1, Option.some(passed)))
	]
	assert.deepStrictEqual(Array.fromIterable(brokenSpans(spans)), [SpanLocator.key(request)])
	assert.strictEqual(timelineOf(spans, root.durationMs).length, spans.length)
	assert.isTrue(HashSet.isEmpty(brokenSpans([passed])))
	// Where the trace itself broke is marked though a step under it broke too.
	assert.strictEqual(timelineOf(spans, root.durationMs, Option.some(SpanLocator.of(root)))[0]?.state, 'failed')
})

it('writes milliseconds to a tenth, with grouped digits', () => {
	assert.strictEqual(milliseconds(1224.2), '1,224.2\u00a0ms')
})

it('marks a failure where it began, leaving the wrappers neutral, without disclosing the diagnostic in a closed row', () => {
	const status = 'StatusCode error (404 POST https://api.example.com/mcp)'
	const root = failed(span(1, '@deslop/gateway-server', 0, 1000, Option.none()), status)
	const upstream = failed(span(2, '@deslop/gateway-server', 10, 900, Option.some(root)), status)
	const request = failed(span(3, '@deslop/gateway-server', 20, 200, Option.some(upstream)), status)

	const spans = [
		root,
		upstream,
		request,
		TraceSpan.make({
			...Struct.pick(span(4, '@deslop/gateway-server', 300, 200, Option.some(upstream)), Struct.keys(TraceSpan.fields)),
			error: Option.some('Sign in required'),
			status: 'denied'
		})
	]
	const stateOf = spanStates(spans)
	assert.deepStrictEqual(Array.map(spans, stateOf), ['propagated', 'propagated', 'failed', 'denied'])
	// Another branch's root keeps its own state when only one branch failed.
	const healthy = span(5, '@deslop/gateway-server', 0, 50, Option.none())
	const denied = TraceSpan.make({
		...Struct.pick(healthy, Struct.keys(TraceSpan.fields)),
		spanId: SpanId.make('0000000000000006'),
		status: 'denied'
	})
	const roots = [healthy, ...spans, denied]
	assert.deepStrictEqual(Array.map(roots, spanStates(roots)), [
		'passed',
		'propagated',
		'propagated',
		'failed',
		'denied',
		'denied'
	])
	assert.strictEqual(
		spanLabel(request, stateOf(request), milliseconds(200), Option.none()),
		'Span 3, gateway, Failed, 200\u00a0ms at 20\u00a0ms'
	)
	assert.strictEqual(
		spanLabel(upstream, stateOf(upstream), milliseconds(900), Option.none()),
		'Span 2, gateway, Child failed, 900\u00a0ms at 10\u00a0ms'
	)
})

// A long chain of nested runtime spans, each a hop deeper, as linked runs of one proxy hang under each other.
function chain(count: number, options: {readonly failAt?: number; readonly from?: TraceSpan} = {}) {
	return Array.mapAccum(Array.range(1, count), Option.fromUndefinedOr(options.from), (parent, id) => {
		const made = span(id, '@deslop/gateway-server', id, 0.01, parent)
		const kept = id === options.failAt ? failed(made, 'Timeout') : made
		return [Option.some(kept), kept]
	})[1]
}

it('includes every returned span in walk order even for deep traces and parent cycles', () => {
	const spans = chain(512, {failAt: 399})
	const head = Option.getOrThrow(Array.head(spans))
	const last = Option.getOrThrow(Array.last(spans))
	const looped = [
		TraceSpan.make({...Struct.pick(head, Struct.keys(TraceSpan.fields)), parent: Option.some(SpanLocator.of(last))}),
		...Array.drop(spans, 1)
	]
	const tracks = timelineOf(looped, Duration.seconds(1))
	assert.deepStrictEqual(Array.map(tracks, Struct.get('id')), Array.map(looped, SpanLocator.key))
})

it('keeps independent failure origins ahead of the wrappers that carry them', () => {
	const wrappers = Array.map(chain(200), item => failed(item, 'Timeout'))
	const second = failed(span(300, 'gateway-server', 210, 1, Option.none()), 'Refused')
	const origins = brokenSpans([...wrappers, second])
	assert.isTrue(HashSet.has(origins, SpanLocator.key(Option.getOrThrow(Array.last(wrappers)))))
	assert.isTrue(HashSet.has(origins, SpanLocator.key(second)))
})

it('names a trace by its root operation, then its service, duration and how it ended', () => {
	const root = span(1, '@deslop/gateway-server', 0, 2400, Option.none(), {name: 'POST /ai/messages'})
	const proxy = span(2, '@deslop/gateway-server', 140, 2200, Option.some(root), {status: 'failed'})
	function trace(spans: readonly TraceSpan[], failure: Option.Option<SpanLocator>) {
		return TraceTree.make({durationMs: root.durationMs, failure, id: root.traceId, spans, start: root.start})
	}
	assert.deepStrictEqual(outcomeOf(trace([root, proxy], Option.some(SpanLocator.of(proxy)))).failed, Option.some(proxy))
	const passed = outcomeOf(trace([root], Option.none()))
	assert.deepStrictEqual([passed.failed, passed.line], [Option.none(), `Passed in ${durationOf(root.durationMs)}`])
})

function ofRun(found: TraceSpan) {
	return TraceSpan.make({
		...Struct.pick(found, Struct.keys(TraceSpan.fields)),
		traceId: TraceId.make('00000000000000000000000000000151')
	})
}

it('reads a run joined to another trace by its own spans: when it started, how long it lasted and how it ended', () => {
	const parent = failed(span(1, '@deslop/gateway-server', 0, 2400, Option.none()), 'Timeout')
	const run = ofRun(span(2, '@deslop/opm-server', 500, 80, Option.some(parent)))
	// A step of its own that outlasts its root.
	const late = ofRun(span(3, '@deslop/opm-server', 540, 460, Option.some(run)))
	function read(spans: readonly TraceSpan[], failure: TraceSpan) {
		const outcome = outcomeOf(
			TraceTree.make({
				durationMs: parent.durationMs,
				failure: Option.some(SpanLocator.of(failure)),
				id: run.traceId,
				spans,
				start: parent.start
			})
		)
		return {...Struct.pick(outcome, ['failed', 'line', 'root']), start: DateTime.toEpochMillis(outcome.start)}
	}
	assert.deepStrictEqual(read([parent, run, late], parent), {
		failed: Option.none(),
		line: 'Passed in 500\u00a0ms',
		root: Option.some(run),
		start: 500
	})
	const broke = failed(late, 'Refused')
	assert.deepStrictEqual(read([parent, run, broke], broke).failed, Option.some(broke))
})

it('cuts a long run to where it broke, what led there and its longest steps, in the order they ran', () => {
	const root = span(1, '@deslop/opm-server', 1, 1000, Option.none())
	const quick = Array.makeBy(20, index =>
		span(10 + index, '@deslop/opm-server', 10 + index, 20 + index, Option.some(root))
	)
	const leads = span(40, '@deslop/opm-server', 40, 3, Option.some(root))
	const broke = span(41, '@deslop/opm-server', 41, 1, Option.some(leads), {status: 'failed'})
	const chart = timelineOf([root, ...quick, leads, broke], root.durationMs)
	const cut = stepsOf(chart, {kept: [], omitted: 0})
	assert.deepStrictEqual(
		Array.map(cut.rows, row => row.span.name),
		['Span 1', 'Span 25', 'Span 26', 'Span 27', 'Span 28', 'Span 29', 'Span 40', 'Span 41']
	)
	assert.strictEqual(cut.hidden, 15)
	// What the server left out counts among the rest.
	assert.strictEqual(stepsOf(chart, {kept: [], omitted: 100}).hidden, 115)
	// Where it broke and the step asked for show however deep they ran, with what they ran in.
	const deep = Array.mapAccum(Array.range(50, 80), root, (above, id) => {
		const under = span(id, '@deslop/opm-server', id, 2, Option.some(above), {status: id === 80 ? 'failed' : 'ok'})
		return [under, under]
	})[1]
	const linked = span(90, '@deslop/opm-server', 90, 1, Option.some(root))
	const names = Array.map(
		stepsOf(timelineOf([root, ...deep, linked], root.durationMs), {kept: [SpanLocator.of(linked)], omitted: 0}).rows,
		row => row.span.name
	)
	assert.deepStrictEqual(names, ['Span 1', 'Span 75', 'Span 76', 'Span 77', 'Span 78', 'Span 79', 'Span 80', 'Span 90'])
	// One more row than fits would only hide itself.
	assert.strictEqual(stepsOf(Array.take(chart, 9), {kept: [], omitted: 0}).hidden, 0)
})
