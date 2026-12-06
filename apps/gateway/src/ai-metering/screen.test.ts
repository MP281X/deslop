import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option} from 'effect'

import {AiModelId} from '@deslop/runtime/shared/ai'

import type {AiUsageBucket, AiUsageWindow} from './contract.ts'
import {totalsOf} from './response.ts'
import {keyChart, payerRows, providerTotals} from './screen.ts'

const START = DateTime.makeUnsafe(0)
const NEXT = DateTime.makeUnsafe(60_000)

it('keeps earlier and direct charges separate, while payer totals and each bucket agree with the ledger', () => {
	const known: AiUsageBucket = {
		app: Option.some('scope'),
		at: START,
		costUsd: 1.5,
		estimatedCalls: 0,
		model: Option.some(AiModelId.make('model-1')),
		provider: Option.some('opencode'),
		spendSource: 'balance',
		tokens: Option.some(100),
		unknownCostCalls: 0,
		unknownTokenRows: 0
	}
	const series = [
		known,
		{...known, app: Option.none(), costUsd: 0.25, model: Option.none(), tokens: Option.none(), unknownTokenRows: 1},
		{
			...known,
			app: Option.none(),
			costUsd: 0.25,
			model: Option.none(),
			provider: Option.none(),
			tokens: Option.none(),
			unknownTokenRows: 1
		},
		{...known, costUsd: 0.25, provider: Option.some('anthropic'), spendSource: 'byok'},
		{...known, at: NEXT, costUsd: 0, tokens: Option.some(10), unknownCostCalls: 1, unknownTokenRows: 1}
	] satisfies AiUsageBucket[]
	const window: AiUsageWindow = {
		range: {count: 2, from: START, sampledAt: NEXT, size: Duration.minutes(1), to: DateTime.makeUnsafe(120_000)},
		report: {budgets: [], month: '2026-03', series, totals: totalsOf(series)}
	}
	assert.deepStrictEqual(providerTotals(window), [
		{cost: '~$0.25', id: 'anthropic', provider: 'anthropic', title: 'Anthropic', tokens: '100'},
		{cost: '~$1.75', id: 'opencode', provider: 'opencode', title: 'OpenCode', tokens: '~110'},
		{cost: '$0.25', id: 'earlier', provider: undefined, title: 'Earlier', tokens: 'Unknown'}
	])
	const current = keyChart(
		{
			range: window.range,
			report: {
				key: Option.some({last4: '1234', lastStatus: Option.none(), provider: 'opencode'}),
				series: [
					known,
					{...known, at: NEXT, costUsd: 0, tokens: Option.some(10), unknownCostCalls: 1, unknownTokenRows: 1}
				]
			}
		},
		'10m'
	)
	assert.strictEqual(current.cost.summary, '~$1.50')
	assert.strictEqual(current.tokens.summary, '~110')
	assert.deepStrictEqual(
		Array.map(current.tokens.readings, reading => reading.value),
		[Option.some(100), Option.some(10)]
	)
	const payer = Option.getOrThrow(Array.head(payerRows(window)))
	assert.strictEqual(payer.item.trailing, '~$2.00')
	assert.deepStrictEqual(Option.getOrThrow(Array.head(payer.readings)).value, Option.some(2))
})

it('keeps exact bucket values and measured zero, without drawing through unknown cost', () => {
	const known = {
		app: Option.none(),
		at: START,
		costUsd: 2,
		estimatedCalls: 0,
		model: Option.none(),
		provider: Option.some('opencode'),
		spendSource: 'go',
		tokens: Option.some(0),
		unknownCostCalls: 0,
		unknownTokenRows: 0
	} satisfies AiUsageBucket
	const range = {
		count: 6,
		from: START,
		sampledAt: DateTime.makeUnsafe(360_000),
		size: Duration.minutes(1),
		to: DateTime.makeUnsafe(360_000)
	}
	const key = Option.some({last4: '1234', lastStatus: Option.none(), provider: 'opencode'} as const)
	const unknown = {...known, at: NEXT, costUsd: 0, unknownCostCalls: 1}
	const zero = {...known, at: DateTime.makeUnsafe(180_000), costUsd: 0}
	const partial = {...known, at: DateTime.makeUnsafe(240_000), unknownCostCalls: 1}
	const chart = keyChart({range, report: {key, series: [known, unknown, zero, partial]}}, '10m')
	assert.strictEqual(chart.cost.summary, '~$4.00')
	// Unknown cost leaves a gap; empty buckets and measured zeros stay exact.
	assert.deepStrictEqual(
		Array.map(chart.cost.readings, reading => reading.value),
		[Option.some(2), Option.none(), Option.some(0), Option.some(0), Option.some(2), Option.some(0)]
	)
	const zeros = keyChart({range, report: {key, series: [zero]}}, '10m')
	assert.strictEqual(zeros.cost.summary, '$0.00')
	assert.deepStrictEqual(
		Array.map(zeros.cost.readings, reading => reading.value),
		Array.makeBy(6, () => Option.some(0))
	)
	const unmeasured = keyChart({range, report: {key, series: [unknown]}}, '10m')
	assert.strictEqual(unmeasured.cost.summary, 'Unknown')
	assert.deepStrictEqual(unmeasured.cost.readings, [])
	assert.strictEqual(keyChart({range, report: {key, series: []}}, '10m').hasCalls, false)
})
