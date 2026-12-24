import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, Struct} from 'effect'

import {ServiceName, Span, SpanId, SpanLink, SpanLocator, SpanMetadata, TraceId} from './contract.ts'
import {traceTree} from './tree.ts'

import {outcomeOf} from '#traces/shared.ts'

const A = '00000000000000000000000000000001'
const B = '00000000000000000000000000000002'
const SERVICE = ServiceName.make('stash-server')
// A stored span as its query answers it; each test names only what it is about.
const OPEN_SPAN = Schema.encodeSync(Span)(
	Span.make({
		attributes: {},
		duration: Option.none(),
		error: Option.none(),
		exception: Option.none(),
		name: '',
		parentSpanId: Option.none(),
		run: Option.none(),
		runtime: 'server',
		service: SERVICE,
		spanId: SpanId.make('0000000000000001'),
		start: DateTime.makeUnsafe(0),
		status: 'ok',
		traceId: TraceId.make(A),
		version: Option.none()
	})
)
function spanOf(fields: Partial<typeof Span.Encoded>) {
	return Struct.assign(Schema.decodeSync(SpanMetadata)({...OPEN_SPAN, ...fields}), {
		failedChildOmitted: false,
		stream: false,
		visible: true
	})
}

const SPANS = [
	spanOf({duration: 100, name: 'capture', start: 10}),
	spanOf({
		duration: 10,
		name: 'read',
		parentSpanId: '0000000000000001',
		spanId: '0000000000000002',
		start: 20,
		status: 'failed'
	}),
	spanOf({duration: 200, name: 'share', runtime: 'web', spanId: '0000000000000003', start: 0, traceId: B}),
	spanOf({
		duration: 20,
		name: 'send',
		parentSpanId: '0000000000000003',
		runtime: 'web',
		spanId: '0000000000000004',
		start: 5,
		traceId: B
	})
]

it('attaches a linked trace beneath the span that started it', () => {
	const links = Schema.decodeSync(Schema.Array(SpanLink))([
		{linkedSpanId: '0000000000000004', linkedTraceId: B, spanId: '0000000000000001', traceId: A}
	])
	assert.deepStrictEqual(
		Array.map(traceTree(TraceId.make(A), SPANS, DateTime.makeUnsafe(0), links).spans, span => [span.name, span.depth]),
		[
			['share', 0],
			['send', 1],
			['capture', 2],
			['read', 3]
		]
	)
})

it('gives a span whose parents loop no parent, so no walk up its parents loops', () => {
	const looped = [
		spanOf({name: 'first', parentSpanId: '0000000000000002', status: 'failed'}),
		spanOf({name: 'second', parentSpanId: '0000000000000001', spanId: '0000000000000002', start: 5})
	]
	const tree = traceTree(TraceId.make(A), looped, DateTime.makeUnsafe(0), [])
	assert.deepStrictEqual(
		Array.map(tree.spans, span => [span.name, span.depth, Option.map(span.parent, Struct.get('spanId'))]),
		[
			['first', 0, Option.none()],
			['second', 1, Option.some(SpanId.make('0000000000000001'))]
		]
	)
	// Two failed spans whose parents loop: the walk makes the first a root over the second, so the trace failed where the second broke.
	const bothFailed = traceTree(
		TraceId.make(A),
		[
			spanOf({name: 'first', parentSpanId: '0000000000000002', status: 'failed'}),
			spanOf({name: 'second', parentSpanId: '0000000000000001', spanId: '0000000000000002', start: 5, status: 'failed'})
		],
		DateTime.makeUnsafe(0),
		[]
	)
	assert.deepStrictEqual(
		Option.map(bothFailed.failure, Struct.get('spanId')),
		Option.some(SpanId.make('0000000000000002'))
	)
})

it('does not blame a failed parent when a gap separates it from the cause', () => {
	const root = {...spanOf({name: 'parent', status: 'failed'}), failedChildOmitted: true}
	const cause = spanOf({name: 'cause', spanId: '0000000000000003', start: 5, status: 'failed'})
	const tree = traceTree(TraceId.make(A), [root, cause], DateTime.makeUnsafe(0), [], 3)
	assert.strictEqual(tree.omitted, 1)
	assert.deepStrictEqual(Option.map(tree.failure, Struct.get('spanId')), Option.some(cause.spanId))
})

it('names, times and blames a trace by its own spans before those of a trace joined to it', () => {
	const other = spanOf({name: 'other', status: 'failed', traceId: B})
	// Its parent never came, so the span sent without one names the trace though it started later.
	const orphan = spanOf({name: 'orphan', parentSpanId: '0000000000000009', spanId: '0000000000000005', start: 1})
	const root = spanOf({name: 'root', spanId: '0000000000000004', start: 5, status: 'failed'})
	const tree = traceTree(TraceId.make(A), [other, orphan, root], DateTime.makeUnsafe(0), [])
	assert.deepStrictEqual(
		[tree.failure, tree.root],
		[Option.some(SpanLocator.of(root)), Option.some(SpanLocator.of(root))]
	)
	const calm = traceTree(TraceId.make(A), [other, orphan], DateTime.makeUnsafe(0), [])
	assert.deepStrictEqual(
		[calm.failure, calm.root],
		[Option.some(SpanLocator.of(other)), Option.some(SpanLocator.of(orphan))]
	)
})

it('blames a failed trace itself though the trace joined under it failed too', () => {
	const own = spanOf({name: 'own', status: 'failed'})
	const under = spanOf({name: 'under', spanId: '0000000000000002', start: 5, status: 'failed', traceId: B})
	const links = Schema.decodeSync(Schema.Array(SpanLink))([
		{linkedSpanId: own.spanId, linkedTraceId: A, spanId: under.spanId, traceId: B}
	])
	const tree = traceTree(TraceId.make(A), [own, under], DateTime.makeUnsafe(0), links)
	assert.deepStrictEqual(tree.failure, Option.some(SpanLocator.of(own)))
})

it('ends a run with its work, not with the stream it started or what runs in it, unless it is that stream', () => {
	const run = spanOf({duration: 15, name: 'round'})
	const stream = {
		...spanOf({duration: 9000, name: 'watch', parentSpanId: '0000000000000001', spanId: '0000000000000002', start: 5}),
		stream: true
	}
	const late = spanOf({
		duration: 1000,
		name: 'late',
		parentSpanId: '0000000000000002',
		spanId: '0000000000000003',
		start: 9000
	})
	const round = traceTree(TraceId.make(A), [run, stream, late], DateTime.makeUnsafe(0), [])
	assert.strictEqual(Duration.toMillis(outcomeOf(round).duration), 15)
	const alone = traceTree(TraceId.make(A), [stream, late], DateTime.makeUnsafe(0), [])
	assert.strictEqual(Duration.toMillis(outcomeOf(alone).duration), 9995)
})
