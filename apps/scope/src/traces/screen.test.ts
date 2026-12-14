import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Function, Option, String, Struct, pipe} from 'effect'

import {TimelineRow, Track, shownSpans, timelineOf, waterfallTicks} from './screen.ts'

import {ServiceName, SpanId, SpanLocator, TraceId, TraceSpan} from '#telemetry/contract.ts'

function span(
	id: number,
	service: string,
	start: number,
	duration: number,
	parent: Option.Option<TraceSpan>,
	status: TraceSpan['status'] = 'ok'
) {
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
		status,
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

it('draws a waterfall along about four round figures', () => {
	assert.deepStrictEqual(waterfallTicks(100), [0, 50, 100])
	assert.deepStrictEqual(waterfallTicks(54), [0, 20, 40])
	assert.deepStrictEqual(waterfallTicks(12_000), [0, 5000, 10_000])
	assert.deepStrictEqual(waterfallTicks(0), [0])
})

it('folds short and deep spans behind one row, keeping every failure and the spans above it', () => {
	const root = span(1, '@deslop/gateway-server', 0, 1000, Option.none())
	const use = span(2, '@deslop/gateway-server', 10, 900, Option.some(root))
	const call = span(3, '@deslop/gateway-server', 20, 200, Option.some(use))
	const failed = span(4, '@deslop/gateway-server', 30, 0.1, Option.some(call), 'failed')
	const quick = Array.makeBy(3, index => span(10 + index, '@deslop/gateway-server', 40, 0.2, Option.some(use)))

	const spans = [root, use, call, failed, span(20, '@deslop/gateway-server', 50, 100, Option.some(call)), ...quick]
	const folded = shownSpans(spans, root.durationMs)
	assert.strictEqual(folded.hidden, 4)
	assert.deepStrictEqual(
		Array.filter(spans, item => folded.shown(SpanLocator.key(item))),
		[root, use, call, failed]
	)
	// One short span alone is drawn rather than folded.
	assert.strictEqual(shownSpans([root, use, ...Array.take(quick, 1)], root.durationMs).hidden, 0)
})
