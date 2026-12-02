import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option} from 'effect'

import {AiModelId} from '@deslop/runtime/shared/ai'

import type {AiUsageBucket, AiUsageWindow} from './contract.ts'
import {totalsOf} from './response.ts'
import {payerRows, spendReport} from './screen.ts'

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
	const openCode = spendReport(window, '10m', 'Cost', 'OpenCode')
	assert.deepStrictEqual(
		Array.map(openCode.figures, item => item.value),
		['~$1.75', '~110']
	)
	assert.deepStrictEqual(
		Array.map(openCode.buckets, row => row.item.trailing),
		['~$0.00', '$1.75']
	)
	const focused = spendReport(window, '10m', 'Tokens', 'OpenCode', Option.getOrThrow(Array.head(openCode.apps)).focus)
	assert.deepStrictEqual(
		Array.map(focused.figures, item => item.value),
		['~$1.50', '~110']
	)
	assert.deepStrictEqual(
		Array.map(focused.models, row => row.item.title),
		['model-1']
	)
	assert.strictEqual(spendReport(window, '10m', 'Cost', 'Earlier').figures[0]?.value, '$0.25')
	assert.strictEqual(spendReport(window, '10m', 'Cost', 'Anthropic').figures[0]?.value, '~$0.25')
	const payer = Option.getOrThrow(Array.head(payerRows(window)))
	assert.strictEqual(payer.item.trailing, '~$2.00')
	assert.deepStrictEqual(Option.getOrThrow(Array.head(payer.readings)).value, Option.some(2))
})
