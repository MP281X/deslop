import {assert, describe, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Struct} from 'effect'

import {AiModelId} from '@deslop/runtime/shared/ai'

import {UsageRange} from './contract.ts'
import {appTitle, usageOf} from './screen.ts'

import {AiUsageBucket, AiUsageReport, AiUsageWindow} from '#ai-metering/contract.ts'

const AT = DateTime.makeUnsafe('2026-12-17T12:00:00Z')

function bucket(fields: Partial<AiUsageBucket>) {
	return AiUsageBucket.make({
		app: Option.none(),
		at: AT,
		costUsd: 0,
		estimatedCalls: 0,
		model: Option.none(),
		provider: Option.none(),
		spendSource: 'balance',
		tokens: Option.none(),
		unknownCostCalls: 0,
		unknownTokenRows: 0,
		...fields
	})
}

function windowOf(series: readonly AiUsageBucket[]) {
	return AiUsageWindow.make({
		range: UsageRange.make({from: DateTime.subtract(AT, {days: 1}), size: Duration.minutes(15), to: AT}),
		report: AiUsageReport.make({series})
	})
}

const haiku = AiModelId.make('claude-haiku-5-5')
const sonnet = AiModelId.make('claude-sonnet-5-5')

describe('usage', () => {
	it('sums every call, then each app and model, the most spent first', () => {
		const usage = usageOf(
			windowOf([
				bucket({app: Option.some('stash'), costUsd: 0.25, model: Option.some(haiku), tokens: Option.some(1200)}),
				bucket({app: Option.some('opm'), costUsd: 1.5, model: Option.some(sonnet), tokens: Option.some(40_000)}),
				bucket({app: Option.some('stash'), costUsd: 0.5, model: Option.some(sonnet), tokens: Option.some(800)})
			])
		)
		assert.isFalse(usage.empty)
		assert.deepStrictEqual(usage.total, {id: 'total', name: 'Total', spend: '$2.25', tokens: '42K'})
		assert.deepStrictEqual(usage.apps, [
			{id: 'opm', name: 'OPM', spend: '$1.50', tokens: '40K'},
			{id: 'stash', name: 'Stash', spend: '$0.75', tokens: '2K'}
		])
		assert.deepStrictEqual(
			Array.map(usage.models, line => [line.name, line.spend]),
			[
				['Claude Sonnet 5.5', '$2.00'],
				['Claude Haiku 5.5', '$0.25']
			]
		)
	})

	it('marks an estimated or incomplete figure with ~, in every sum it reaches', () => {
		const usage = usageOf(
			windowOf([
				bucket({app: Option.some('trips'), costUsd: 0.1, spendSource: 'byok', tokens: Option.some(10)}),
				bucket({app: Option.some('scope'), costUsd: 0.2, tokens: Option.some(20), unknownTokenRows: 1}),
				bucket({app: Option.some('deploy'), costUsd: 0.3, tokens: Option.some(30), unknownCostCalls: 2})
			])
		)
		assert.deepStrictEqual(usage.total, {id: 'total', name: 'Total', spend: '~$0.60', tokens: '~60'})
		assert.deepStrictEqual(usage.apps, [
			{id: 'deploy', name: 'Deploy', spend: '~$0.30', tokens: '30'},
			{id: 'scope', name: 'Scope', spend: '$0.20', tokens: '~20'},
			{id: 'trips', name: 'Trips', spend: '~$0.10', tokens: '10'}
		])
	})

	it('lists calls that name no app or model last, as Other', () => {
		const usage = usageOf(
			windowOf([
				bucket({costUsd: 3, tokens: Option.some(5)}),
				bucket({app: Option.some('stash'), costUsd: 0.01, model: Option.some(haiku)})
			])
		)
		assert.deepStrictEqual(Array.map(usage.apps, Struct.get('name')), ['Stash', 'Other'])
		assert.deepStrictEqual(Array.map(usage.models, Struct.get('name')), ['Claude Haiku 5.5', 'Other'])
	})

	it('names each model once, a dated snapshot on its model’s line', () => {
		const usage = usageOf(
			windowOf([
				bucket({costUsd: 0.25, model: Option.some(haiku), tokens: Option.some(100)}),
				bucket({costUsd: 0.5, model: Option.some(AiModelId.make('claude-haiku-5-5-20261001')), tokens: Option.some(50)})
			])
		)
		assert.deepStrictEqual(usage.models, [
			{id: 'Claude Haiku 5.5', name: 'Claude Haiku 5.5', spend: '$0.75', tokens: '150'}
		])
	})

	it('counts a model id that names nothing as Other', () => {
		const usage = usageOf(windowOf([bucket({costUsd: 0.1, model: Option.some(AiModelId.make('anthropic/'))})]))
		assert.deepStrictEqual(Array.map(usage.models, Struct.get('name')), ['Other'])
	})

	it('says when there were no calls', () => {
		const usage = usageOf(windowOf([]))
		assert.isTrue(usage.empty)
		assert.deepStrictEqual(usage.apps, [])
		assert.strictEqual(usage.total.spend, '$0.00')
	})

	it('names an app Gateway does not list by its words', () => {
		assert.strictEqual(appTitle('opm'), 'OPM')
		assert.strictEqual(appTitle('my-new-app'), 'My New App')
	})
})
