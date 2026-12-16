import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Function, HashSet, Option, Record, String, Struct, pipe} from 'effect'

import {
	TimelineRow,
	Track,
	milliseconds,
	spanLabel,
	omittedLabel,
	spanStates,
	timelineOf,
	toggleSpan,
	unitOf,
	waterfallTicks
} from './screen.ts'

import {ServiceName, SpanId, SpanLocator, TraceId, TraceSpan} from '#telemetry/contract.ts'
import {failureOf} from '#telemetry/screen.ts'
import {brokenSpans} from '#telemetry/shared.ts'

function span(id: number, service: string, start: number, duration: number, parent: Option.Option<TraceSpan>) {
	const time = Duration.millis(duration)
	return TraceSpan.make({
		depth: Option.match(parent, {onNone: Function.constant(0), onSome: current => Number.increment(current.depth)}),
		duration: Option.some(time),
		durationMs: time,
		error: Option.none(),
		exception: Option.none(),
		name: `Span ${id}`,
		offsetMs: Duration.millis(start),
		parent: Option.map(parent, SpanLocator.of),
		run: Option.none(),
		runtime: 'unknown',
		service: ServiceName.make(service),
		spanId: SpanId.make(String.padStart(`${id}`, 16, '0')),
		start: DateTime.makeUnsafe(start),
		status: 'ok',
		traceId: TraceId.make('00000000000000000000000000000150'),
		version: Option.none()
	})
}

it('keeps quiet gaps and unscaled backend spans on the overview, with one backend clock after the handoff', () => {
	const phone = span(1, '@deslop/stash-ios', 0, 1000, Option.none())
	const server = span(2, '@deslop/stash-server', 402, 4, Option.some(phone))
	const nested = span(3, '@deslop/stash-server', 403, 2, Option.some(server))
	const separate = span(4, '@deslop/stash-server', 408, 6, Option.some(phone))
	const auth = span(5, '@deslop/auth-server', 405, 10, Option.some(nested))
	const rows = timelineOf([phone, server, nested, auth, separate], phone.durationMs)
	const tracks = Array.filter(rows, TimelineRow.isAnyOf(['Track']))
	const headers = Array.filter(rows, TimelineRow.isAnyOf(['Heading']))
	assert.deepEqual(Array.map(headers, Struct.get('label')), ['Server detail'])
	assert.deepEqual(
		pipe(
			rows,
			Array.filter(TimelineRow.isAnyOf(['Scale'])),
			Array.map(row => [row.start, row.end])
		),
		[
			[0, 1000],
			[402, 415]
		]
	)
	assert.deepEqual(
		pipe(
			tracks,
			Array.take(3),
			Array.map(row => ({app: row.app, ms: row.ms, tracks: row.tracks}))
		),
		[
			{app: 'stash', ms: 1000, tracks: [Track.make({left: 0, width: 1})]},
			{
				app: 'stash',
				ms: 10,
				tracks: [Track.make({left: 0.402, width: 0.004}), Track.make({left: 0.408, width: 0.006})]
			},
			{app: 'auth', ms: 10, tracks: [Track.make({left: 0.405, width: 0.01})]}
		]
	)
	assert.deepEqual(
		pipe(
			tracks,
			Array.drop(3),
			Array.map(row => [Option.map(row.span, Struct.get('spanId')), row.tracks[0]])
		),
		[
			[Option.some(server.spanId), Track.make({left: 0, width: 4 / 13})],
			[Option.some(nested.spanId), Track.make({left: 1 / 13, width: 2 / 13})],
			[Option.some(separate.spanId), Track.make({left: 6 / 13, width: 6 / 13})],
			[Option.some(auth.spanId), Track.make({left: 3 / 13, width: 10 / 13})]
		]
	)
})

it('keeps a single app and instant spans on the whole request clock', () => {
	const root = span(1, 'stash-ios', 0, 200, Option.none())
	const event = span(2, 'stash-ios', 120, 0, Option.some(root))
	const tracks = Array.filter(timelineOf([root, event], root.durationMs), TimelineRow.isAnyOf(['Track']))
	assert.deepEqual(
		Array.map(tracks, row => [Option.map(row.span, Struct.get('spanId')), row.tracks]),
		[
			[Option.some(root.spanId), [Track.make({left: 0, width: 1})]],
			[Option.some(event.spanId), [Track.make({left: 0.6, width: 0})]]
		]
	)
})

it('anchors the ruler at the actual end of the trace or zoomed interval', () => {
	assert.deepStrictEqual(waterfallTicks(0, 95), [0, 47.5, 95])
	assert.deepStrictEqual(waterfallTicks(10, 54), [10, 32, 54])
	assert.deepStrictEqual(waterfallTicks(0, 0), [0, 0, 0])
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
	assert.strictEqual(timelineOf(spans, root.durationMs).length, Number.increment(spans.length))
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

it('marks a failure where it began and on the root, the spans it passed through passed, without disclosing the diagnostic in a closed row', () => {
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
	assert.deepStrictEqual(Array.map(spans, stateOf), ['failed', 'passed', 'failed', 'denied'])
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
		'failed',
		'passed',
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
		'Span 2, gateway, Passed, 900\u00a0ms at 10\u00a0ms'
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
	const tracks = Array.filter(timelineOf(looped, Duration.seconds(1)), TimelineRow.isAnyOf(['Track']))
	assert.deepStrictEqual(Array.map(tracks, Struct.get('id')), Array.map(looped, SpanLocator.key))
	assert.strictEqual(omittedLabel(2), '2 more spans not drawn')
	assert.strictEqual(omittedLabel(1), '1 more span not drawn')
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
