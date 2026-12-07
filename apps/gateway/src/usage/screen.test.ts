import {assert, it} from '@effect/vitest'

import {Cause, DateTime, Duration, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {boardOf, colorIndexes, indexOf, listWaits, readPane} from './screen.ts'

import type {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {ConnectionGeneration, ServerId} from '#connections/contract.ts'
import type {McpUsageWindow} from '#connections/contract.ts'

const outage = Cause.fail(
	AuthError.make({cause: Option.none(), message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})
)
const refusal = Cause.fail(
	AuthError.make({cause: Option.none(), message: 'Admin access required', reason: AuthReason.cases.Refused.make({})})
)
const inventory = AsyncResult.success(['server'])
const usage = AsyncResult.success(3)

it('a chart outage or refusal never withholds an authorized directory', () => {
	assert.deepEqual(readPane(inventory, 'MCP servers').value, Option.some(['server']))
	assert.deepEqual(readPane(AsyncResult.failure(outage), 'MCP usage'), {
		loading: false,
		problem: Option.some('Couldn’t load MCP usage'),
		retry: true,
		value: Option.none()
	})
	assert.deepEqual(readPane(AsyncResult.failureWithPrevious(refusal, {previous: Option.some(usage)}), 'MCP usage'), {
		loading: false,
		problem: Option.some('Access denied · MCP usage'),
		retry: false,
		value: Option.none()
	})
})

it('only the affected pane retains its stale sample, with Retry', () => {
	assert.deepEqual(readPane(AsyncResult.failureWithPrevious(outage, {previous: Option.some(usage)}), 'AI spend'), {
		loading: false,
		problem: Option.some('Couldn’t refresh AI spend'),
		retry: true,
		value: Option.some(3)
	})
	const waiting = readPane(AsyncResult.initial<readonly string[]>(), 'AI keys')
	assert.isTrue(listWaits(waiting, readPane(AsyncResult.success([]), 'MCP servers')))
	assert.isFalse(listWaits(waiting, readPane(inventory, 'MCP servers')))
})

const dayEnd = DateTime.makeUnsafe('2026-12-04T12:00:00Z')
const dayRange = {
	count: 96,
	from: DateTime.subtractDuration(dayEnd, Duration.hours(24)),
	sampledAt: dayEnd,
	size: Duration.minutes(15),
	to: dayEnd
}
const scope = ServerId.make('scope')

function bucket(minutesAgo: number, provider: AiProvider, tokens: number, costUsd: number) {
	return {
		app: Option.none(),
		at: DateTime.subtractDuration(dayEnd, Duration.minutes(minutesAgo)),
		costUsd,
		estimatedCalls: 0,
		model: Option.none(),
		provider: Option.some(provider),
		spendSource: 'balance',
		tokens: Option.some(tokens),
		unknownCostCalls: 0,
		unknownTokenRows: 0
	} satisfies AiUsageBucket
}

const ai = {
	range: dayRange,
	report: {series: [bucket(30, 'anthropic', 100, 1), bucket(60, 'anthropic', 300, 2), bucket(75, 'openai', 50, 0.5)]}
} satisfies AiUsageWindow
const mcp = {
	range: dayRange,
	report: [
		{
			generation: ConnectionGeneration.make('g1'),
			id: scope,
			series: [{at: DateTime.subtractDuration(dayEnd, Duration.minutes(60)), calls: 4}]
		}
	]
} satisfies McpUsageWindow

function dayBoard() {
	return Option.getOrThrowWith(
		boardOf('24h', {ai: Option.some(ai), keys: Option.none(), mcp: Option.some(mcp), servers: Option.none()}),
		() => new TypeError('A board')
	)
}

it('a day is 24 hourly slots that hold every bucket, with the busiest first shown', () => {
	const board = dayBoard()
	assert.strictEqual(board.length, 24)
	assert.strictEqual(board.tokens, 400)
	assert.strictEqual(board.calls, 4)
	assert.deepEqual(board.keys, ['openai', 'anthropic'])
	assert.deepEqual(board.servers, ['scope'])
	assert.strictEqual(board.moments[board.peak]?.keys['anthropic']?.tokens, 400)
})

it('a slot keeps its number as the window slides, and a slot that left has no index', () => {
	const board = dayBoard()
	assert.isTrue(Option.isNone(indexOf(board, board.first - 1)))
	assert.deepEqual(indexOf(board, board.first + 3), Option.some(3))
	assert.isTrue(Option.isNone(indexOf(board, board.first + board.length)))
})

it('the keys and servers take colours in order and leave Gateway’s own', () => {
	assert.deepEqual(colorIndexes(dayBoard()), {anthropic: 2, openai: 0, scope: 3})
})
