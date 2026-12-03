import {assert, it} from '@effect/vitest'

import {Duration, Option} from 'effect'

import {spanInDirection} from './shared.ts'

import {SpanId, TraceId, locatorOf, spanKey} from '#telemetry/contract.ts'

const TRACE = TraceId.make('00000000000000000000000000000001')
const SPANS = [
	{
		depth: 0,
		durationMs: Duration.millis(1000),
		offsetMs: Duration.zero,
		spanId: SpanId.make('0000000000000001'),
		traceId: TRACE
	},
	{
		depth: 1,
		durationMs: Duration.millis(400),
		offsetMs: Duration.zero,
		spanId: SpanId.make('0000000000000002'),
		traceId: TRACE
	},
	{
		depth: 1,
		durationMs: Duration.millis(500),
		offsetMs: Duration.millis(500),
		spanId: SpanId.make('0000000000000003'),
		traceId: TRACE
	},
	{
		depth: 2,
		durationMs: Duration.millis(100),
		offsetMs: Duration.zero,
		spanId: SpanId.make('0000000000000004'),
		traceId: TRACE
	},
	{
		depth: 2,
		durationMs: Duration.millis(100),
		offsetMs: Duration.millis(500),
		spanId: SpanId.make('0000000000000005'),
		traceId: TRACE
	}
] as const

it('finds peers in tree order and parents and children by full locator', () => {
	const root = {...SPANS[0], parent: Option.none()}
	const first = {...SPANS[1], parent: Option.some(locatorOf(root))}
	const second = {...SPANS[2], parent: Option.some(locatorOf(root))}
	const linked = {
		...SPANS[3],
		parent: Option.some(locatorOf(first)),
		spanId: second.spanId,
		traceId: TraceId.make('00000000000000000000000000000002')
	}
	const other = {...SPANS[4], parent: Option.some(locatorOf(second))}
	const tree = [root, first, linked, second, other]
	assert.deepStrictEqual(spanInDirection(tree, spanKey(linked), 'ArrowUp'), Option.some(first))
	assert.deepStrictEqual(spanInDirection(tree, spanKey(first), 'ArrowDown'), Option.some(linked))
	assert.deepStrictEqual(spanInDirection(tree, spanKey(linked), 'ArrowRight'), Option.some(other))
	assert.deepStrictEqual(spanInDirection(tree, spanKey(other), 'ArrowLeft'), Option.some(linked))
	assert.deepStrictEqual(spanInDirection(tree, spanKey(other), 'ArrowRight'), Option.none())
	assert.deepStrictEqual(spanInDirection(tree, spanKey(linked), 'ArrowLeft'), Option.none())
	assert.deepStrictEqual(spanInDirection([root, first, second, other], spanKey(first), 'ArrowDown'), Option.none())
	assert.deepStrictEqual(spanInDirection([root, first, second, other], spanKey(linked), 'ArrowUp'), Option.none())
})
