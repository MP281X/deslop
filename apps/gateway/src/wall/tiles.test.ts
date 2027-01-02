import {assert, it} from '@effect/vitest'

import {Array, DateTime, Function, Number, Option, Schema, Struct} from 'effect'

import {Hour, Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {appTiles} from './apps.ts'
import type {UseRange} from './contract.ts'
import {deviceTiles} from './devices.ts'
import {keyTiles} from './keys.ts'
import {aiModelName, costsOver, costSteps, monthOf} from './shared.ts'

import {AiHour, AiModelId} from '#ai-metering/contract.ts'
import {AiKeyEntry, AiKeyId} from '#ai-proxy/contract.ts'
import {CookieSession} from '#sessions/contract.ts'

const NOW = DateTime.makeUnsafe('2026-12-24T01:30:00Z')

function used(ago: number, costUsd: number, more: Partial<AiHour> = {}) {
	return AiHour.make({
		ago,
		app: Option.some('stash'),
		calls: 1,
		costUncertain: false,
		costUsd,
		keyId: Option.some(AiKeyId.make('kept')),
		model: Option.some(AiModelId.make('claude-haiku-5-5')),
		provider: Option.some('anthropic'),
		tokens: 10,
		tokensUncertain: false,
		...more
	})
}

function hoursAgo(hours: number) {
	return DateTime.subtract(NOW, {hours})
}

function session(id: string, fields: Partial<CookieSession>) {
	return {
		current: false,
		host: Option.none(),
		session: CookieSession.make({
			activeHours: 1,
			address: Option.none(),
			browser: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15',
			createdAt: hoursAgo(50),
			expiresAt: DateTime.add(hoursAgo(2), {days: 30}),
			id: SessionId.make(id),
			lastActivityAt: Option.some(hoursAgo(2)),
			mark: Option.none(),
			name: 'person',
			userId: UserId.make('github:1'),
			...fields
		})
	}
}

it('an app is odd only when its last day cost far more than its usual day and more than small change', () => {
	// Thirty cents over three days is ten cents a day.
	const [stash] = appTiles([used(0, 4), used(30, 0.1), used(80, 0.2)], NOW)
	assert.deepStrictEqual(
		Option.map(Option.fromUndefinedOr(stash), Struct.pick(['cause', 'figure', 'health', 'words'])),
		Option.some({cause: Option.some('$4.00 in 24h'), figure: '40×', health: 'odd', words: 'its usual'})
	)
	assert.deepStrictEqual(stash?.hours[23]?.health, 'odd')
	// The same leap in cents, a quiet rise, a first day, and a second one, which has no usual yet.
	for (const calls of [
		[used(0, 0.9), used(80, 0.01)],
		[used(0, 4), used(80, 3)],
		[used(0, 4)],
		[used(0, 4), used(24, 0.1)]
	]) {
		assert.deepStrictEqual(Array.map(appTiles(calls, NOW), Struct.get('health')), ['fine'])
	}
	// Without a usual, a day of real money still stands out, also from calls that name no app.
	for (const calls of [[used(0, 5)], [used(0, 5), used(80, 0)], [used(0, 5, {app: Option.none()})]]) {
		assert.deepStrictEqual(Array.map(appTiles(calls, NOW), Struct.pick(['figure', 'health'])), [
			{figure: '$5.00', health: 'odd'}
		])
	}
})

// Each share's name, what fills its bar and its value.
function shares(tile: Tile) {
	return Array.map(tile.parts, part => [part.name, part.share, part.value])
}

it('an app shows what each model took of its thirty days, ~ where any is estimated', () => {
	const tiles = appTiles(
		[
			used(1, 1),
			used(2, 0.5, {costUncertain: true, model: Option.some(AiModelId.make('gemini-3.5-flash-lite'))}),
			used(30, 0.5, {model: Option.some(AiModelId.make('anthropic/claude-haiku-5-5-20261001'))})
		],
		NOW
	)
	assert.deepStrictEqual(
		Array.map(tiles, tile => [tile.figure, Array.map(tile.measures, Struct.get('figure')), shares(tile)]),
		[
			[
				'~$1.50',
				['~$2.00'],
				[
					['Claude Haiku 5.5', 0.75, '$1.50'],
					['Gemini 3.5 Flash Lite', 0.25, '~$0.50']
				]
			]
		]
	)
})

it('thirty days reach from the oldest one still read to the last 24 hours, the dearest at full height', () => {
	const month = monthOf([used(719, 1), used(24, 2), used(23, 1), used(0, 3), used(50, 0)], NOW)
	assert.strictEqual(month.hours.length, 30)
	assert.deepStrictEqual(
		Array.flatMap(month.hours, (day, at) => (day.much > 0 ? [[at, Number.round(Hour.reach(day), 2), day.peak]] : [])),
		[
			[0, 0.25, false],
			// Its calls cost nothing.
			[27, 0, false],
			[28, 0.5, false],
			[29, 1, true]
		]
	)
	assert.deepStrictEqual(month.hours[29]?.value, Option.some('$4.00'))
	// What was spent today is not yesterday's, though most of these 24 hours are.
	assert.deepStrictEqual(
		Option.flatMap(Option.fromUndefinedOr(month.hours[29]), Struct.get('at')),
		Option.some(Hour.clockAt(NOW, 0))
	)
	// Across midnight, the peak names the hour with the largest total over all models and replaced keys.
	const multiModel = monthOf(
		[
			used(0, 2, {model: Option.some(AiModelId.make('claude-haiku-5-5'))}),
			used(0, 2, {model: Option.some(AiModelId.make('gemini-3.5-flash-lite')), provider: Option.some('opencode')}),
			used(2, 3, {model: Option.some(AiModelId.make('claude-haiku-5-5'))})
		],
		NOW
	)
	assert.deepStrictEqual(multiModel.hours[29]?.value, Option.some('$7.00'))
	assert.deepStrictEqual(
		Option.flatMap(Option.fromUndefinedOr(multiModel.hours[29]), Struct.get('at')),
		Option.some(Hour.clockAt(NOW, 0))
	)
	const replacedKey = monthOf(
		[
			used(0, 2, {keyId: Option.some(AiKeyId.make('previous'))}),
			used(0, 2, {keyId: Option.some(AiKeyId.make('kept'))}),
			used(2, 3, {keyId: Option.some(AiKeyId.make('previous'))})
		],
		NOW
	)
	assert.deepStrictEqual(
		Option.flatMap(Option.fromUndefinedOr(replacedKey.hours[29]), Struct.get('at')),
		Option.some(Hour.clockAt(NOW, 0))
	)
	// Half an hour before midnight, wherever this runs, the oldest hour still read is a day later, and its first bar names the same day.
	const late = DateTime.toUtc(
		DateTime.makeZonedUnsafe('2026-12-24T23:30:00', {adjustForTimeZone: true, timeZone: DateTime.zoneMakeLocal()})
	)
	const lateMonth = monthOf([], late)
	assert.deepStrictEqual(lateMonth.from, Option.some('25 Nov'))
	assert.deepStrictEqual(
		Option.flatMap(Option.fromUndefinedOr(lateMonth.hours[0]), first => Hour.when(first, {days: true, now: late})),
		Option.some('25 Nov')
	)
	// Two walls built a minute apart in the same hour stay equal, so live streams resend nothing while idle.
	const sameWall = Schema.toEquivalence(Wall)
	const nextMinute = DateTime.add(NOW, {minutes: 1})
	assert.isTrue(
		sameWall(
			Wall.make({tiles: [...appTiles([used(1, 1)], NOW), ...keyTiles([], [used(1, 1)], NOW)]}),
			Wall.make({tiles: [...appTiles([used(1, 1)], nextMinute), ...keyTiles([], [used(1, 1)], nextMinute)]})
		)
	)
})

// Every amount on each tile.
function shown(calls: readonly AiHour[]) {
	return Array.map(appTiles(calls, NOW), tile => [
		tile.figure,
		...Array.map(tile.measures, Struct.get('figure')),
		...Array.map(tile.parts, Struct.get('value'))
	])
}

it('an app says its spend is unknown where no price is, never that it spent nothing', () => {
	const unpriced = used(1, 0, {costUncertain: true, model: Option.some(AiModelId.make('claude-haiku-9'))})
	assert.deepStrictEqual(shown([unpriced]), [['Unknown', 'Unknown', 'Unknown']])
	assert.deepStrictEqual(shown([unpriced, used(1, 1)]), [['~$1.00', '~$1.00', '$1.00', 'Unknown']])
	assert.deepStrictEqual(shown([used(1, 0.004, {costUncertain: true})]), [['<1¢', '<1¢', '<1¢']])
	// A share of nothing is no line.
	assert.deepStrictEqual(shown([used(1, 0)]), [['$0.00', '$0.00']])
})

it('an app is left out while its last day cost nothing, also one whose calls were free', () => {
	assert.deepStrictEqual(
		Array.map([used(30, 1), used(1, 0), used(1, 0, {costUncertain: true}), used(1, 0.004)], call =>
			Array.map(appTiles([call], NOW), Struct.get('quiet'))
		),
		[[true], [true], [false], [false]]
	)
})

it('a refused key is broken since its first refusal, and one never saved still takes a paste', () => {
	const tiles = keyTiles(
		[
			AiKeyEntry.make({
				keyId: AiKeyId.make('kept'),
				last4: '1234',
				lastStatus: Option.some(401),
				provider: 'anthropic',
				refusedCalls: 86,
				refusedSince: Option.some(hoursAgo(2))
			})
		],
		[used(5, 1)],
		NOW
	)
	assert.deepStrictEqual(
		Array.map(tiles, tile => [
			tile.name,
			`${tile.figure} ${tile.words}`,
			tile.health,
			Option.isSome(tile.removal),
			tile.takes,
			Array.countBy(tile.hours, hour => hour.health === 'broken')
		]),
		[
			['Anthropic', '86 calls refused', 'broken', true, true, 3],
			['OpenCode', '0 keys saved', 'fine', false, true, 0]
		]
	)
})

it('a key shows which app spent it', () => {
	const key = AiKeyEntry.make({
		keyId: AiKeyId.make('kept'),
		last4: '1234',
		lastStatus: Option.some(200),
		provider: 'anthropic',
		refusedCalls: 0,
		refusedSince: Option.none()
	})
	const other = {costUncertain: true, provider: Option.some('opencode' as const)}
	const tiles = keyTiles(
		[key],
		[
			used(5, 3),
			used(6, 1, {app: Option.none()}),
			used(7, 9, other),
			used(5, 2, {keyId: Option.none()}),
			used(5, 4, {keyId: Option.some(AiKeyId.make('previous'))})
		],
		NOW
	)
	assert.deepStrictEqual(Array.map(tiles, shares), [
		[
			['Stash', 0.75, '$3.00'],
			['Other', 0.25, '$1.00']
		],
		[]
	])
})

it('a browser shows the hours it was used in, the one used last first, and only another one can be signed out', () => {
	const tiles = deviceTiles(
		[
			session('app', {browser: 'Gateway/1 (iPhone)', lastActivityAt: Option.none()}),
			// Used in the hour of its last activity and three hours before it.
			session('other', {activeHours: 0b1001, address: Option.some('203.0.113.4')}),
			{...session('mine', {lastActivityAt: Option.some(hoursAgo(3))}), current: true}
		],
		NOW
	)
	assert.deepStrictEqual(
		Array.map(tiles, tile => [
			tile.name,
			tile.figure,
			tile.words,
			Option.isSome(tile.removal),
			Option.getOrUndefined(tile.badge),
			Array.flatMap(tile.hours, (hour, at) => (hour.much > 0 ? [at] : []))
		]),
		[
			['This Mac', 'Now', '', false, 'laptopcomputer', [20]],
			['Safari on Mac', '2', 'hours ago', true, 'laptopcomputer', [18, 21]],
			['iPhone', '2', 'days ago', true, undefined, []]
		]
	)
	// It says that a browser is outside, never its address.
	assert.deepStrictEqual(Array.map(tiles[1]?.facts ?? [], Struct.get('value')), ['2d ago', 'Outside the tailnet'])
	assert.deepStrictEqual(tiles[1]?.hours[21]?.value, Option.some('Used'))
	assert.isFalse(Array.some(tiles[1]?.hours ?? [], Struct.get('peak')))
})

it('names a model as people do, from the id a provider reports', () => {
	assert.deepStrictEqual(
		Array.map(['claude-haiku-5-5', 'anthropic/claude-opus-4-1-20250805', 'gemini-3.5-flash-lite'], id =>
			aiModelName(AiModelId.make(id))
		),
		['Claude Haiku 5.5', 'Claude Opus 4.1', 'Gemini 3.5 Flash Lite']
	)
})

function costLine(calls: readonly AiHour[], range: UseRange) {
	return Array.map(costSteps(costsOver(calls, range)), step =>
		Option.getOrElse(step.reach, Function.constant('unknown'))
	)
}

it('draws what calls cost over a range, and leaves out what nobody knows the price of', () => {
	const day = costLine([used(0, 4), used(0, 4), used(1, 0), used(2, 0, {costUncertain: true}), used(23, 0.01)], '24h')
	assert.deepStrictEqual(day, [0.05, ...Array.replicate(0, 20), 'unknown', 0, 1])
	const week = costLine([used(5, 1), used(6, 2), used(167, 2)], '7d')
	assert.deepStrictEqual(week, [1, ...Array.replicate(0, 25), 1, 0.5])
	assert.deepStrictEqual(costLine([used(23, 1), used(719, 2)], '30d'), [1, ...Array.replicate(0, 28), 0.5])
	assert.deepStrictEqual(costLine([], '24h'), Array.replicate(0, 24))
})
