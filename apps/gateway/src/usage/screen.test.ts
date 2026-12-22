import {assert, describe, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {figureText} from '@deslop/components/format'
import {AiModelId} from '@deslop/runtime/shared/ai'

import {UsageRange} from './contract.ts'
import {appTitle, spendContext, usageOf} from './screen.ts'
import {type UsageLine, flowOf} from './shared.ts'

import {PersonBucket, SpendBucket, spendWindow} from '#ai-metering/report.ts'

const AT = DateTime.makeUnsafe('2026-12-17T12:00:00Z')

function bucket(fields: Partial<SpendBucket>) {
	return SpendBucket.make({
		app: Option.none(),
		at: DateTime.toEpochMillis(DateTime.subtract(AT, {hours: 1})),
		costUncertain: false,
		costUsd: 0,
		model: Option.none(),
		provider: Option.none(),
		tokens: 0,
		tokensUncertain: false,
		...fields
	})
}

function windowOf(routes: readonly SpendBucket[], people: readonly PersonBucket[] = []) {
	return spendWindow(UsageRange.make({from: DateTime.subtract(AT, {days: 1}), size: Duration.hours(1), to: AT}), {
		people,
		routes
	})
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
				bucket({app: Option.some('stash'), costUsd: 0.25, model: Option.some(haiku), tokens: 1200}),
				bucket({app: Option.some('opm'), costUsd: 1.5, model: Option.some(sonnet), tokens: 40_000}),
				bucket({app: Option.some('stash'), costUsd: 0.5, model: Option.some(sonnet), tokens: 800})
			]),
			'24h'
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
				bucket({app: Option.some('trips'), costUncertain: true, costUsd: 0.1, tokens: 10}),
				bucket({app: Option.some('scope'), costUsd: 0.2, tokens: 20, tokensUncertain: true}),
				bucket({app: Option.some('deploy'), costUncertain: true, costUsd: 0.3, tokens: 30})
			]),
			'24h'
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
				bucket({costUsd: 3, tokens: 5}),
				bucket({app: Option.some('stash'), costUsd: 0.01, model: Option.some(haiku)})
			]),
			'24h'
		)
		assert.deepStrictEqual(Array.map(usage.apps, Struct.get('name')), ['Stash', 'Other'])
		assert.deepStrictEqual(Array.map(usage.models, Struct.get('name')), ['Claude Haiku 5.5', 'Other'])
	})

	it('names each model once, a dated snapshot on its model’s line', () => {
		const usage = usageOf(
			windowOf([
				bucket({costUsd: 0.25, model: Option.some(haiku), tokens: 100}),
				bucket({costUsd: 0.5, model: Option.some(AiModelId.make('claude-haiku-5-5-20261001')), tokens: 50})
			]),
			'24h'
		)
		assert.deepStrictEqual(Array.map(usage.models, text), [
			{id: 'Claude Haiku 5.5', name: 'Claude Haiku 5.5', spend: '$0.75', tokens: '150'}
		])
	})

	it('counts a model id that names nothing as Other', () => {
		const usage = usageOf(windowOf([bucket({costUsd: 0.1, model: Option.some(AiModelId.make('anthropic/'))})]), '24h')
		assert.deepStrictEqual(Array.map(usage.models, Struct.get('name')), ['Other'])
	})

	it('counts tokens even when calls cost nothing', () => {
		const usage = usageOf(windowOf([bucket({tokens: 500})]), '24h')
		assert.strictEqual(spendContext(usage, '24h'), '500 tokens')
	})

	it('says when there were no calls', () => {
		const usage = usageOf(windowOf([]), '24h')
		assert.isTrue(usage.empty)
		assert.deepStrictEqual(Array.map(usage.apps, text), [])
		assert.strictEqual(figureText(usage.total.spend), '$0.00')
		assert.isTrue(Option.isNone(usage.peak))
	})

	it('charts every slot of the span, an empty one as nothing spent, and reads out the costliest', () => {
		const usage = usageOf(
			windowOf([
				bucket({at: DateTime.toEpochMillis(DateTime.subtract(AT, {minutes: 30})), costUsd: 0.5}),
				bucket({at: DateTime.toEpochMillis(DateTime.subtract(AT, {minutes: 25})), costUsd: 0.75}),
				bucket({at: DateTime.toEpochMillis(DateTime.subtract(AT, {hours: 2})), costUsd: 0.25})
			]),
			'24h'
		)
		assert.strictEqual(usage.points.length, 24)
		assert.strictEqual(usage.points[23], 1.25)
		assert.strictEqual(usage.points[22], 0.25)
		assert.strictEqual(Number.sumAll(usage.points), 1.5)
		assert.isTrue(Option.exists(usage.peak, String.startsWith('peak $1.25 at ')))
	})

	it('marks an estimated slot with ~ in the chart’s peak and readouts, and only the app it came from', () => {
		const usage = usageOf(
			windowOf([
				bucket({app: Option.some('trips'), costUncertain: true, costUsd: 0.5}),
				bucket({app: Option.some('scope'), costUsd: 0.25}),
				bucket({
					app: Option.some('trips'),
					at: DateTime.toEpochMillis(DateTime.subtract(AT, {hours: 2})),
					costUsd: 0.25
				})
			]),
			'24h'
		)
		assert.isTrue(Option.exists(usage.peak, String.startsWith('peak ~$0.75 at ')))
		assert.deepStrictEqual(pipe(usage.readouts, Array.takeRight(2), Array.map(Struct.pick(['parts', 'value']))), [
			{parts: [{label: 'Trips', value: '$0.25'}], value: '$0.25'},
			{
				parts: [
					{label: 'Trips', value: '~$0.50'},
					{label: 'Scope', value: '$0.25'}
				],
				value: '~$0.75'
			}
		])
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
		]),
		'24h'
	)
	const flow = flowOf(Option.some(report), Option.some([]), '7d', 'Claude Haiku 5.5')
	assert.deepStrictEqual(Array.map(flow.targets, Struct.get('id')), ['anthropic', 'openai', 'opencode', ''])
	assert.deepStrictEqual(Array.map(flow.apps, Struct.get('path')), ['/?app=stash&range=7d', '/?app=trips&range=7d', ''])
	assert.strictEqual(flow.left.length, 3)
	assert.strictEqual(flow.right.length, 3)
	for (const side of [flow.left, flow.right]) {
		// Both sides carry the whole spend at one scale, inside the chart.
		assert.closeTo(Number.sumAll(Array.map(side, Struct.get('width'))), 0.62, 1e-10)
		assert.isTrue(
			Array.every(side, band => band.start >= 0 && Number.max(band.start, band.end) + band.width <= 1 + 1e-10)
		)
		assert.strictEqual(Array.countBy(side, Struct.get('active')), 2)
	}
	assert.strictEqual(flowOf(Option.none(), Option.some([]), '24h', '').targets.length, 3)

	// Beside another person's spend, only what it was charged to: the viewer's own keys say nothing about theirs.
	const theirs = flowOf(Option.some(report), Option.none(), '24h', '')
	assert.isFalse(theirs.manageable)
	assert.deepStrictEqual(Array.map(theirs.targets, Struct.get('value')), ['$5.00', '$1.00', '$1.00'])
	assert.deepStrictEqual(flowOf(Option.none(), Option.none(), '24h', '').targets, [])
})

it('counts a stored call whose app or person does not read, with its cost', () => {
	const stored = {
		at: DateTime.toEpochMillis(DateTime.subtract(AT, {hours: 1})),
		costUncertain: 0,
		costUsd: 0.5,
		model: haiku,
		provider: 'anthropic',
		tokens: 1,
		tokensUncertain: 0
	}
	const usage = usageOf(
		windowOf(
			Array.map(['My Script', 'stash'], app => Schema.decodeUnknownSync(SpendBucket)({...stored, app})),
			Array.map(['', 'github:1'], person => Schema.decodeUnknownSync(PersonBucket)({...stored, person}))
		),
		'24h'
	)
	assert.deepStrictEqual(
		Array.map(usage.apps, line => [line.name, figureText(line.spend)]),
		[
			['Stash', '$0.50'],
			['Other', '$0.50']
		]
	)
	assert.strictEqual(figureText(usage.total.spend), '$1.00')
})

it('charts a model named like a property every object has, beside an app that never called it', () => {
	const routes = [
		bucket({app: Option.some('stash'), costUsd: 1, model: Option.some(AiModelId.make('vendor/__proto__'))}),
		bucket({app: Option.some('trips'), costUsd: 1, model: Option.some(haiku)})
	]
	const flow = flowOf(Option.some(usageOf(windowOf(routes), '24h')), Option.some([]), '24h', '')
	assert.deepStrictEqual([flow.models.length, flow.left.length, flow.right.length], [2, 2, 2])
})
