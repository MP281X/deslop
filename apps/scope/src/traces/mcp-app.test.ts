import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, String} from 'effect'

import {verdictOf, waterfallOf} from './mcp-app.ts'

import {AppName, ServiceName, SpanId, TraceId, locatorOf} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'

function span(
	id: number,
	start: number,
	duration: number,
	parent: Option.Option<TraceSpan>,
	error = Option.none<string>()
) {
	const time = Duration.millis(duration)
	return {
		depth: Option.match(parent, {onNone: Function.constant(0), onSome: current => current.depth + 1}),
		duration: Option.some(time),
		durationMs: time,
		error,
		exception: Option.none(),
		name: `Span ${id}`,
		offsetMs: Duration.millis(start),
		parent: Option.map(parent, locatorOf),
		run: Option.none(),
		runtime: 'unknown',
		service: ServiceName.make('@deslop/deploy-server'),
		spanId: SpanId.make(String.padStart(`${id}`, 16, '0')),
		start: DateTime.makeUnsafe(start),
		status: Option.isSome(error) ? 'failed' : 'ok',
		traceId: TraceId.make('00000000000000000000000000000150'),
		version: Option.none()
	} satisfies TraceSpan
}

const root = span(1, 0, 900, Option.none())
const slow = span(2, 10, 600, Option.some(root))
const broken = span(3, 20, 2, Option.some(slow), Option.some('Could not verify the port\nat stack'))
const quick = span(4, 700, 5, Option.some(root))
const tree = {
	durationMs: root.durationMs,
	failure: Option.some(locatorOf(broken)),
	id: root.traceId,
	spans: [root, slow, broken, quick],
	start: DateTime.makeUnsafe(0)
}

it('gives the model the failing span, its first error line and the slowest spans below the root', () => {
	const verdict = verdictOf(tree, [])
	assert.deepEqual(
		verdict.failure,
		Option.some({
			app: AppName.make('deploy'),
			error: 'Could not verify the port',
			logs: [],
			ms: 2,
			name: 'Span 3',
			spanId: broken.spanId
		})
	)
	assert.deepEqual(
		Array.map(verdict.slowest, current => current.name),
		['Span 2', 'Span 4', 'Span 3']
	)
	assert.strictEqual(verdict.spans, 4)
})

it('gives the app every span in tree order, with an error only on failed spans', () => {
	const waterfall = waterfallOf(tree)
	assert.deepEqual(
		Array.map(waterfall.spans, current => [current.name, current.depth, current.failed, Option.isSome(current.error)]),
		[
			['Span 1', 0, false, false],
			['Span 2', 1, false, false],
			['Span 3', 2, true, true],
			['Span 4', 1, false, false]
		]
	)
})
