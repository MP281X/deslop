import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Layer, Number, Option, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {BatteryExport, BatteryReport} from '@deslop/runtime/shared/battery'

import {BatteryDay} from './contract.ts'
import {batteryOf} from './days.ts'
import {Battery} from './server.ts'

import {Telemetry} from '#telemetry/server.ts'

const NOW = DateTime.makeUnsafe('2026-06-20T09:00:00Z')
const TODAY = Math.floor(DateTime.toEpochMillis(NOW) / Duration.toMillis('1 day'))

const database = Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)
const layer = Battery.layer.pipe(Layer.provideMerge(Telemetry.layer), Layer.provideMerge(database))

function report(
	start: string,
	background: Option.Option<Duration.Duration>,
	processor = Option.none<Duration.Duration>()
) {
	const from = DateTime.makeUnsafe(start)
	return BatteryReport.make({
		background,
		end: DateTime.add(from, {days: 1}),
		graphics: Option.none(),
		processor,
		start: from
	})
}

function send(reports: readonly BatteryReport[]) {
	return Battery.use(battery => battery.save(BatteryExport.make({app: 'stash', reports})))
}

it.layer(layer)(test =>
	test.effect(
		'files a report once, under the day it covers and not the one it came',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(DateTime.toEpochMillis(NOW))
			// Midnight to midnight in Italy, handed over days later and twice, the second time in part.
			yield* send([
				report('2026-06-15T22:00:00Z', Option.some(Duration.minutes(4)), Option.some(Duration.minutes(9))),
				report('2026-06-16T22:00:00Z', Option.some(Duration.minutes(5)))
			])
			yield* send([report('2026-06-15T22:00:00Z', Option.some(Duration.minutes(4)))])
			// Longer ago than any chart or usual reaches.
			yield* send([report('2026-04-01T22:00:00Z', Option.some(Duration.minutes(4)))])
			const days = yield* Battery.use(Struct.get('days'))
			assert.deepStrictEqual(
				Array.map(days, day => [TODAY - day.day, day.background, day.processor]),
				[
					[4, Option.some(Duration.minutes(4)), Option.some(Duration.minutes(9))],
					[3, Option.some(Duration.minutes(5)), Option.none()]
				]
			)
		})
	)
)

// Days up to yesterday, by how many minutes the app was at work unseen.
function told(minutes: readonly number[], last = 1) {
	return batteryOf(
		Array.map(minutes, (spent, at) =>
			BatteryDay.make({
				app: 'stash',
				background: Option.some(Duration.minutes(spent)),
				day: TODAY - last - Number.decrement(minutes.length) + at,
				graphics: Option.none(),
				processor: Option.none()
			})
		),
		NOW
	)
}

it('calls a day odd only far above the week before it, by a minute or more, while it is news', () => {
	assert.deepStrictEqual(
		Option.map(told([4, 5, 4, 5, 4, 5, 40]).jump, found => [found.background, found.usual, found.date]),
		Option.some([Duration.minutes(40), Duration.minutes(5), '19 Jun'])
	)
	assert.isTrue(Option.isNone(told([4, 5, 4, 5, 4, 5, 10]).jump))
	// Seconds, too few days to know a usual, a jump that ended, and one long past.
	assert.isTrue(Option.isNone(told([0.1, 0.1, 0.1, 0.1, 0.1, 0.5]).jump))
	assert.isTrue(Option.isNone(told([4, 5, 4, 5, 40]).jump))
	assert.isTrue(Option.isNone(told([4, 5, 4, 5, 4, 40, 5]).jump))
	assert.isTrue(Option.isNone(told([4, 5, 4, 5, 4, 40], 3).jump))
})

it('draws thirty days up to today, the odd one marked, and nothing where nothing was told', () => {
	const [background, more] = told([4, 5, 4, 5, 4, 40, 0]).measures
	assert.isUndefined(more)
	assert.deepStrictEqual(
		pipe(
			background?.hours ?? [],
			Array.takeRight(4),
			Array.map(hour => [hour.health, hour.value, hour.peak])
		),
		[
			['fine', Option.some('4\u00A0min'), false],
			['odd', Option.some('40\u00A0min'), true],
			['fine', Option.some('0\u00A0ms'), false],
			['fine', Option.none(), false]
		]
	)
	assert.strictEqual(background?.hours.length, 30)
	assert.deepStrictEqual(batteryOf([], NOW), {jump: Option.none(), measures: []})
})
