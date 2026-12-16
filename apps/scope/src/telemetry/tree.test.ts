import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, Struct} from 'effect'

import {
	AppName,
	CountedOperation,
	OperationKey,
	OperationTrace,
	RetainedService,
	ServiceName,
	Span,
	SpanId,
	SpanLink,
	SpanMetadata,
	TraceId
} from './contract.ts'
import {overviewOf, traceTree} from './tree.ts'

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

type Input = {
	readonly app: string
	readonly duration: number
	readonly failed: boolean
	readonly id: string
	readonly name: string
	readonly start: number
}
const INPUTS: readonly Input[] = [
	{app: 'stash', duration: 10, failed: false, id: A, name: 'capture', start: 30},
	{app: 'stash', duration: 100, failed: false, id: B, name: 'capture', start: 20},
	{app: 'gateway', duration: 20, failed: true, id: '00000000000000000000000000000003', name: 'connect', start: 10}
]
function counted(input: Input) {
	return {
		operation: CountedOperation.make({
			app: AppName.make(input.app),
			count: 1,
			failures: input.failed ? 1 : 0,
			latest: DateTime.makeUnsafe(input.start),
			name: input.name,
			p50Ms: Duration.millis(input.duration),
			p95Ms: Duration.millis(input.duration),
			runtime: 'server',
			state: input.failed ? 'failing' : 'healthy',
			usualMs: Option.none()
		}),
		trace: Schema.decodeSync(OperationTrace)({duration: input.duration, id: input.id, start: input.start})
	}
}
const RETAINED = [
	RetainedService.make({count: 2, failures: 0, service: ServiceName.make('stash')}),
	RetainedService.make({count: 1, failures: 1, service: ServiceName.make('gateway')})
]
// The overview of counted operations, each with its one kept trace.
function overviewOfInputs(inputs: readonly Input[]) {
	const rows = Array.map(inputs, counted)
	return overviewOf(
		Array.map(rows, Struct.get('operation')),
		OperationKey.group(
			rows,
			row => OperationKey.of(row.operation),
			row => row.trace
		),
		RETAINED
	)
}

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

it('counts operations in the selected range while keeping retained app tabs', () => {
	assert.sameDeepMembers(
		Array.map(overviewOfInputs(Array.take(INPUTS, 1)).apps, app => [
			app.name,
			Array.map(app.operations, operation => [operation.name, operation.count])
		]),
		[
			['gateway', []],
			['stash', [['capture', 1]]]
		]
	)
})

it('orders failing operations before newer successful operations', () => {
	assert.deepStrictEqual(
		Array.map(
			Option.getOrThrow(
				Array.findFirst(
					overviewOfInputs([
						{...Option.getOrThrow(Array.get(INPUTS, 0)), name: 'recent'},
						{...Option.getOrThrow(Array.get(INPUTS, 1)), failed: true, name: 'broken'}
					]).apps,
					app => app.name === 'stash'
				)
			).operations,
			Struct.get('name')
		),
		['broken', 'recent']
	)
})
