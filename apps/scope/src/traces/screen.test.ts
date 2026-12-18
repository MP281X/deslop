import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Function, HashSet, Option, Record, String, Struct} from 'effect'

import {durationOf} from '@deslop/components/format'

import {milliseconds, spanLabel, spanStates, timelineOf, toggleSpan, traceHeading, unitOf} from './screen.ts'

import {ServiceName, SpanId, SpanLocator, TraceId, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {failureOf, spanDetail} from '#telemetry/screen.ts'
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
	const chart = timelineOf(spans, phone.durationMs, '14:42')
	assert.deepStrictEqual(Array.map(chart.rows, Struct.get('id')), Array.map(spans, SpanLocator.key))
	assert.deepStrictEqual(
		Array.map(chart.rows, row => [row.left, row.fraction]),
		[
			[0, 1],
			[0.402, 0.004],
			[0.403, 0.002],
			[0.405, 0.01],
			[0.408, 0.006]
		]
	)
})

it('anchors quarters at the actual trace bounds, including instant and submillisecond spans', () => {
	const whole = span(1, 'stash-ios', 0, 8100, Option.none())
	const event = span(2, 'stash-ios', 8100, 0, Option.some(whole))
	const chart = timelineOf([whole, event], whole.durationMs, '14:42')
	assert.deepStrictEqual(chart.ticks, ['0', '2', '4.1', '6.1', '8.1'])
	assert.strictEqual(chart.unit, 's')
	assert.deepStrictEqual(
		Array.map(chart.rows, row => [row.left, row.fraction]),
		[
			[0, 1],
			[1, 0]
		]
	)
	const quick = span(3, 'stash-ios', 0, 0.3, Option.none())
	assert.strictEqual(timelineOf([quick], quick.durationMs, '14:42').rows[0]?.fraction, 1)
	const zero = span(4, 'stash-ios', 0, 0, Option.none())
	assert.deepStrictEqual(timelineOf([zero], zero.durationMs, '14:42').ticks, ['0', '', '', '', ''])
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

// A span a failure passed through, with the status line Effect leaves on it.
function failed(found: TraceSpan, error: string) {
	return TraceSpan.make({
		...Struct.pick(found, Struct.keys(TraceSpan.fields)),
		error: Option.some(error),
		status: 'failed'
	})
}

it('marks where a failure began, says it as an HTTP status from its request, and keeps shorter spans in the waterfall', () => {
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
	assert.deepStrictEqual(failureOf(request), {
		code: 'POST api.example.com/mcp',
		http: {host: 'api.example.com', path: 'POST /mcp', status: 'HTTP 404 Not Found'},
		text: 'HTTP 404 from'
	})
	assert.deepStrictEqual(failureOf(failed(passed, 'Timeout')), {code: 'Span 4', text: 'Timeout in'})
	assert.strictEqual(timelineOf(spans, root.durationMs, '14:42').rows.length, spans.length)
	assert.isTrue(HashSet.isEmpty(brokenSpans([passed])))
})

it('labels a trace’s ruler in the unit its duration reads in, with grouped digits', () => {
	// The ruler reads in the unit the trace's own duration does, so its last figure and the row's agree.
	const hours = unitOf(Duration.hours(5))
	assert.deepStrictEqual([hours.label, hours.show(9_000_000)], ['h', '2.5'])
	assert.deepStrictEqual(
		[unitOf(Duration.minutes(30)).label, unitOf(Duration.seconds(30)).label, unitOf(Duration.millis(400)).label],
		['min', 's', 'ms']
	)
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
	const tracks = timelineOf(looped, Duration.seconds(1), '14:42').rows
	assert.deepStrictEqual(Array.map(tracks, Struct.get('id')), Array.map(looped, SpanLocator.key))
})

it('keeps independent disclosures for identical span ids from linked traces', () => {
	const first = SpanLocator.of(span(1, 'gateway-server', 0, 4, Option.none()))
	const linked = SpanLocator.make({spanId: first.spanId, traceId: TraceId.make('11111111111111111111111111111111')})
	const open = toggleSpan(toggleSpan({}, first), linked)
	assert.deepStrictEqual(Record.keys(open), [SpanLocator.key(first), SpanLocator.key(linked)])
	assert.deepStrictEqual(Record.keys(toggleSpan(open, first)), [SpanLocator.key(linked)])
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
	// The figure keeps its digits and unit together with the format's own space.
	const took = durationOf(root.durationMs)
	assert.deepStrictEqual(traceHeading(trace([root, proxy], Option.some(SpanLocator.of(proxy)))), {
		subtitle: `Failed · Gateway · ${took}`,
		title: 'POST /ai/messages'
	})
	// A run that passed names the span its time went to, by the time it spent itself.
	const passed = span(2, '@deslop/gateway-server', 140, 2200, Option.some(root), {name: 'fetch'})
	const inner = span(3, '@deslop/gateway-server', 150, 1500, Option.some(passed), {name: 'read'})
	assert.strictEqual(
		traceHeading(trace([root, passed, inner], Option.none())).subtitle,
		`Gateway · ${took} · Passed · slowest read ${durationOf(inner.durationMs)}`
	)
	assert.strictEqual(traceHeading(trace([root], Option.none())).subtitle, `Gateway · ${took} · Passed`)
	assert.deepStrictEqual(traceHeading(trace([], Option.none())), {subtitle: `${took} · Passed`, title: 'Trace'})
})
