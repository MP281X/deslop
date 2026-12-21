import {assert, describe, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, String, Struct} from 'effect'

import {figureText} from '@deslop/components/format'
import {AiModelId} from '@deslop/runtime/shared/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {UsageRange} from './contract.ts'
import {appTitle, spendContext, usageOf as usageOver} from './screen.ts'
import {type UsageLine, flowOf} from './shared.ts'

import {AiUsageBucket, AiUsageReport, AiUsageWindow} from '#ai-metering/contract.ts'

const AT = DateTime.makeUnsafe('2026-12-17T12:00:00Z')
const ADA = UserId.make('github:1')
const KEN = UserId.make('github:2')

function bucket(fields: Partial<AiUsageBucket>) {
	return AiUsageBucket.make({
		app: Option.none(),
		at: DateTime.subtract(AT, {hours: 1}),
		costUsd: 0,
		estimatedCalls: 0,
		model: Option.none(),
		owner: ADA,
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

// The day's spend, each person by their handle.
function usageOf(window: AiUsageWindow) {
	return usageOver(window, '24h', owner => (owner === ADA ? 'ada' : 'ken'))
}

// A line as it reads, its spend as text.
function text(line: UsageLine) {
	return {id: line.id, name: line.name, spend: figureText(line.spend), tokens: line.tokens}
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
		assert.deepStrictEqual(text(usage.total), {id: 'total', name: 'Total', spend: '$2.25', tokens: '42K'})
		assert.deepStrictEqual(Array.map(usage.apps, text), [
			{id: 'opm', name: 'OPM', spend: '$1.50', tokens: '40K'},
			{id: 'stash', name: 'Stash', spend: '$0.75', tokens: '2K'}
		])
		assert.deepStrictEqual(
			Array.map(usage.models, line => [line.name, figureText(line.spend)]),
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
		assert.deepStrictEqual(text(usage.total), {id: 'total', name: 'Total', spend: '~$0.60', tokens: '~60'})
		assert.deepStrictEqual(Array.map(usage.apps, text), [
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
		assert.deepStrictEqual(Array.map(usage.models, text), [
			{id: 'Claude Haiku 5.5', name: 'Claude Haiku 5.5', spend: '$0.75', tokens: '150'}
		])
	})

	it('counts a model id that names nothing as Other', () => {
		const usage = usageOf(windowOf([bucket({costUsd: 0.1, model: Option.some(AiModelId.make('anthropic/'))})]))
		assert.deepStrictEqual(Array.map(usage.models, Struct.get('name')), ['Other'])
	})

	it('counts tokens even when calls cost nothing', () => {
		const usage = usageOf(windowOf([bucket({tokens: Option.some(500)})]))
		assert.strictEqual(spendContext(usage, '24h'), '500 tokens')
	})

	it('says when there were no calls', () => {
		const usage = usageOf(windowOf([]))
		assert.isTrue(usage.empty)
		assert.deepStrictEqual(Array.map(usage.apps, text), [])
		assert.strictEqual(figureText(usage.total.spend), '$0.00')
		assert.isTrue(Option.isNone(usage.peak))
	})

	it('gives each line its share of the whole, as its bar', () => {
		const usage = usageOf(
			windowOf([bucket({app: Option.some('opm'), costUsd: 3}), bucket({app: Option.some('stash'), costUsd: 1})])
		)
		assert.deepStrictEqual(Array.map(usage.apps, Struct.get('share')), [0.75, 0.25])
		assert.strictEqual(usage.total.share, 1)
	})

	it('charts every slot of the span, an empty one as nothing spent, and reads out the costliest', () => {
		const usage = usageOf(
			windowOf([
				bucket({at: DateTime.subtract(AT, {minutes: 30}), costUsd: 0.5}),
				bucket({at: DateTime.subtract(AT, {minutes: 25}), costUsd: 0.75}),
				bucket({at: DateTime.subtract(AT, {hours: 2}), costUsd: 0.25})
			])
		)
		assert.strictEqual(usage.points.length, 96)
		assert.strictEqual(usage.points[94], 1.25)
		assert.strictEqual(usage.points[88], 0.25)
		assert.strictEqual(Number.sumAll(usage.points), 1.5)
		assert.isTrue(Option.exists(usage.peak, String.startsWith('peak $1.25 at ')))
	})

	it('lists each person’s spend only when more than one person spent', () => {
		assert.deepStrictEqual(usageOf(windowOf([bucket({costUsd: 1})])).people, [])
		const usage = usageOf(windowOf([bucket({costUsd: 1}), bucket({costUsd: 2, owner: KEN})]))
		assert.deepStrictEqual(
			Array.map(usage.people, line => [line.name, figureText(line.spend)]),
			[
				['ken', '$2.00'],
				['ada', '$1.00']
			]
		)
	})

	it('names an app Gateway does not list by its words', () => {
		assert.strictEqual(appTitle('opm'), 'OPM')
		assert.strictEqual(appTitle('my-new-app'), 'My New App')
	})
})

it('conserves spend across fan-in and fan-out and keeps unused credentials accessible', () => {
	const model = Option.some(AiModelId.make('claude-haiku-5-5'))
	const report = usageOf(
		windowOf([
			bucket({app: Option.some('trips'), costUsd: 3, model, provider: Option.some('anthropic')}),
			bucket({app: Option.some('stash'), costUsd: 2, model, provider: Option.some('anthropic')}),
			bucket({app: Option.some('stash'), costUsd: 1, model, provider: Option.some('opencode')}),
			bucket({costUsd: 1})
		])
	)
	const flow = flowOf(Option.some(report), [], '7d', 'Claude Haiku 5.5')
	assert.deepStrictEqual(Array.map(flow.targets, Struct.get('id')), ['anthropic', 'openai', 'opencode', ''])
	assert.deepStrictEqual(Array.map(flow.apps, Struct.get('path')), ['/?app=stash&range=7d', '/?app=trips&range=7d', ''])
	assert.strictEqual(flow.left.length, 3)
	assert.strictEqual(flow.right.length, 3)
	for (const side of [flow.left, flow.right]) {
		assert.closeTo(Number.sumAll(Array.map(side, Struct.get('width'))), 0.76 / 4, 1e-10)
		assert.strictEqual(Array.countBy(side, Struct.get('active')), 2)
	}
	assert.strictEqual(flowOf(Option.none(), [], '10m', '').targets.length, 3)
})
