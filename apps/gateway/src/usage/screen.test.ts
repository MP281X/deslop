import {assert, it} from '@effect/vitest'

import {Number, Function, Array, Cause, DateTime, Duration, Option, Struct} from 'effect'
import type {Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {
	barsOf,
	boardOf,
	callTrend,
	dollarTick,
	homeGroups,
	keyTrend,
	lookupRead,
	problemOf,
	readPane,
	spanOf,
	spendLabel,
	spendParts,
	tokensLabel,
	totalOver
} from './screen.ts'

import {AiUsageBucket, AiUsageReport, AiUsageWindow} from '#ai-metering/contract.ts'
import {AiKeyEntry} from '#ai-proxy/contract.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {keyRows} from '#ai-proxy/screen.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import {
	ConnectionGeneration,
	McpUsageBucket,
	McpUsageServer,
	McpUsageWindow,
	ServerHost,
	ServerId,
	WatchedConnection
} from '#connections/contract.ts'
import {serverRows} from '#connections/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {UsageRange} from '#usage/contract.ts'

const outage = Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})}))
const refusal = Cause.fail(
	AuthError.make({message: 'Admin access required', reason: AuthReason.cases.Refused.make({})})
)
const inventory = AsyncResult.success(['server'])
const usage = AsyncResult.success(3)

it('a chart outage or refusal never withholds an authorized directory', () => {
	assert.deepEqual(readPane(inventory, 'MCP servers').value, Option.some(['server']))
	assert.deepEqual(readPane(AsyncResult.failure(outage), 'MCP usage'), {
		read: PaneRead.Failed({message: 'Couldn’t load MCP usage', retry: true}),
		stale: Option.none(),
		value: Option.none()
	})
	assert.deepEqual(readPane(AsyncResult.failureWithPrevious(refusal, {previous: Option.some(usage)}), 'MCP usage'), {
		read: PaneRead.Failed({message: 'Access denied · MCP usage', retry: false}),
		stale: Option.none(),
		value: Option.none()
	})
})

it('only the affected pane retains its stale sample, with Retry', () => {
	const stale = readPane(AsyncResult.failureWithPrevious(outage, {previous: Option.some(usage)}), 'AI spend')
	assert.deepEqual(stale, {read: READY, stale: Option.some('Couldn’t refresh AI spend'), value: Option.some(3)})
	assert.deepEqual(problemOf(stale), Option.some({retry: true, text: 'Couldn’t refresh AI spend'}))
	assert.deepEqual(
		lookupRead([readPane(usage, 'AI spend'), stale]),
		Option.some(PaneRead.Failed({message: 'Couldn’t refresh AI spend', retry: true}))
	)
	assert.deepEqual(lookupRead([readPane(AsyncResult.initial(), 'AI keys')]), Option.some(LOADING))
})

const dayEnd = DateTime.makeUnsafe('2026-12-04T12:00:00Z')
const dayRange = UsageRange.make({
	from: DateTime.subtractDuration(dayEnd, Duration.hours(24)),
	size: Duration.minutes(15),
	to: dayEnd
})
const scope = ServerId.make('scope')

function bucket(
	minutesAgo: number,
	provider: AiProvider,
	tokens: number,
	costUsd: number,
	patch: Partial<Schema.Struct.Type<typeof AiUsageBucket.fields>> = {}
) {
	return AiUsageBucket.make({
		app: Option.none(),
		at: DateTime.subtractDuration(dayEnd, Duration.minutes(minutesAgo)),
		costUsd,
		estimatedCalls: 0,
		model: Option.none(),
		provider: Option.some(provider),
		spendSource: 'balance',
		tokens: Option.some(tokens),
		unknownCostCalls: 0,
		unknownTokenRows: 0,
		...patch
	})
}

const ai = AiUsageWindow.make({
	range: dayRange,
	report: AiUsageReport.make({
		series: [bucket(30, 'anthropic', 100, 1), bucket(60, 'anthropic', 300, 2), bucket(75, 'openai', 50, 0.5)]
	})
})
const mcp = McpUsageWindow.make({
	range: dayRange,
	report: [
		McpUsageServer.make({
			id: scope,
			series: [McpUsageBucket.make({at: DateTime.subtractDuration(dayEnd, Duration.minutes(60)), calls: 4})]
		})
	]
})

function dayBoard() {
	return Option.getOrThrowWith(
		boardOf('24h', {ai: Option.some(ai), keys: Option.none(), mcp: Option.some(mcp), servers: Option.none()}),
		() => new TypeError('A board')
	)
}

it('a day is 24 hourly slots that hold every bucket', () => {
	const board = dayBoard()
	assert.strictEqual(board.length, 24)
	assert.strictEqual(board.cost, 3)
	assert.deepEqual(board.keys, ['openai', 'anthropic'])
	assert.deepEqual(board.servers, ['scope'])
})

it('spend splits by app and by model in name order, through one key or all, over the slots asked', () => {
	const board = dayBoard()
	const calls = AiUsageWindow.make({
		range: dayRange,
		report: AiUsageReport.make({
			series: [
				bucket(30, 'anthropic', 100, 1, {app: Option.some('stash'), model: Option.some(AiModelId.make('opus'))}),
				bucket(150, 'anthropic', 300, 2, {app: Option.some('opm'), model: Option.some(AiModelId.make('opus'))}),
				bucket(75, 'openai', 50, 0.5, {app: Option.some('stash'), model: Option.some(AiModelId.make('gpt'))})
			]
		})
	})
	const whole = spendParts(Option.some(calls), board, spanOf(board, Option.none()), Option.none())
	assert.strictEqual(whole.apps[0]?.fraction, 1)
	assert.strictEqual(whole.apps[0]?.label, 'OPM')
	assert.strictEqual(whole.apps[1]?.fraction, 0.75)
	assert.deepEqual(
		Array.map(whole.apps, part => [part.name, part.use.cost]),
		[
			['opm', 2],
			['stash', 1.5]
		]
	)
	assert.deepEqual(
		Array.map(whole.models, part => [part.name, part.use.tokens]),
		[
			['gpt', 50],
			['opus', 400]
		]
	)
	const anthropic = spendParts(Option.some(calls), board, spanOf(board, Option.none()), Option.some('anthropic'))
	assert.deepEqual(
		Array.map(anthropic.apps, part => [part.name, part.use.cost]),
		[
			['opm', 2],
			['stash', 1]
		]
	)
	const last = spendParts(
		Option.some(calls),
		board,
		spanOf(board, Option.some(Number.decrement(board.length))),
		Option.none()
	)
	assert.deepEqual(Array.map(last.apps, Struct.get('name')), ['stash'])
})

it('marks a cost uncertain when its payer reports no exact spend or a call was estimated or unpriced', () => {
	assert.isFalse(AiUsageBucket.uncertain(bucket(0, 'anthropic', 0, 1)))
	assert.isTrue(AiUsageBucket.uncertain(bucket(0, 'anthropic', 0, 1, {spendSource: 'byok'})))
	assert.isTrue(AiUsageBucket.uncertain(bucket(0, 'anthropic', 0, 1, {spendSource: 'openai'})))
	assert.isTrue(AiUsageBucket.uncertain(bucket(0, 'anthropic', 0, 1, {estimatedCalls: 1})))
	assert.isTrue(AiUsageBucket.uncertain(bucket(0, 'anthropic', 0, 1, {unknownCostCalls: 1})))
})

it('a token count that leaves out unreported rows is marked, as an uncertain spend is', () => {
	const partial = AiUsageWindow.make({
		range: dayRange,
		report: AiUsageReport.make({
			series: [bucket(30, 'anthropic', 100, 1), bucket(150, 'anthropic', 300, 2, {unknownTokenRows: 1})]
		})
	})
	const board = Option.getOrThrowWith(
		boardOf('24h', {ai: Option.some(partial), keys: Option.none(), mcp: Option.none(), servers: Option.none()}),
		() => new TypeError('A board')
	)
	assert.strictEqual(tokensLabel(totalOver(board, spanOf(board, Option.none()))), '~400')
	assert.strictEqual(tokensLabel(totalOver(board, spanOf(board, Option.some(Number.decrement(board.length))))), '100')
})

it('shows the same half-cent total whichever way the calls are grouped', () => {
	const use = {costUncertain: false, missing: 0, tokens: 0, tokensUncertain: false}
	assert.strictEqual(spendLabel({...use, cost: 19.324999999999996}), '$19.33')
	assert.strictEqual(spendLabel({...use, cost: 19.325000000000003}), '$19.33')
})

it('labels the spend gridlines apart without the dollar sign the heading carries', () => {
	assert.deepEqual(Array.map([0, 5000, 10_000, 15_000], dollarTick), ['0', '0.005', '0.010', '0.015'])
	assert.strictEqual(dollarTick(2_500_000), '2.5')
})

it('marks estimates, distinguishes an unknown amount from zero and preserves tiny grid steps', () => {
	const use = {costUncertain: true, missing: 0, tokens: 0, tokensUncertain: false}
	assert.strictEqual(spendLabel({...use, cost: 0.03}), '~$0.03')
	assert.strictEqual(spendLabel({...use, cost: 0, missing: 1}), '~Unknown')
	assert.deepEqual(Array.map([1, 2, 3, 2500], dollarTick), ['0.000001', '0.000002', '0.000003', '0.0025'])
})

it('draws spend in each provider’s colour and calls in the regular chart colour', () => {
	const bars = barsOf(dayBoard(), 'neutral', Function.identity)
	assert.strictEqual(bars.keys['anthropic']?.[0]?.color, 'anthropic')
	assert.strictEqual(bars.servers[ServerId.make('scope')]?.[0]?.color, 'neutral')
})

it('a row’s line spans the whole range against its own busiest slot, and stays flat without calls', () => {
	const board = dayBoard()
	const calls = callTrend(board, scope)
	assert.strictEqual(calls.length, 24)
	assert.deepEqual(
		Array.filter(calls, share => share > 0),
		[1]
	)
	assert.deepEqual(
		Array.filter(keyTrend(board, 'anthropic'), share => share > 0),
		[1]
	)
	assert.deepEqual(callTrend(board, ServerId.make('quiet')), Array.makeBy(24, Function.constant(0)))
})

function key(provider: AiProvider, options: {readonly refused: boolean}) {
	return AiKeyEntry.make({
		addedAt: dayEnd,
		last4: '1234',
		lastStatus: options.refused ? Option.some(401) : Option.none(),
		provider
	})
}

it('what needs attention leads: its group over the other, its row first in it, and the range is said once', () => {
	const servers = serverRows(
		[
			WatchedConnection.make({
				addedAt: dayEnd,
				error: Option.none(),
				generation: ConnectionGeneration.make('current'),
				host: ServerHost.make('scope.fixture.invalid'),
				id: scope,
				name: 'Scope',
				names: [],
				status: 'Connected',
				tools: 0
			})
		],
		{}
	)
	const views = {key: (row: KeyRow) => row.provider, server: (row: ServerRow) => row.id}
	assert.deepEqual(
		homeGroups<string>(
			'24h',
			{keys: keyRows([key('openai', {refused: false}), key('anthropic', {refused: true})]), servers},
			views
		),
		[
			{key: 'keys', rows: ['anthropic', 'openai'], title: 'Keys', trailing: 'Spend · 24h'},
			{key: 'servers', rows: ['scope'], title: 'Servers', trailing: 'Calls'}
		]
	)
	assert.deepEqual(
		Array.map(
			homeGroups<string>('24h', {keys: keyRows([key('openai', {refused: false})]), servers}, views),
			Struct.get('trailing')
		),
		['Calls · 24h', 'Spend']
	)
})
