import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option} from 'effect'

import {historyPoints, pointReadout} from '@deslop/components/chart'

import {ConnectionGeneration, ServerHost, ServerId} from './contract.ts'
import type {WatchedConnection} from './contract.ts'
import {callsChart, markOf, serverRows} from './screen.ts'

import {bucketReadings, seriesOf} from '#usage/screen.ts'

it('draws only this server’s bucket and never shows the old generation’s counts or timeline', () => {
	const old: WatchedConnection = {
		error: Option.none(),
		generation: ConnectionGeneration.make('previous'),
		host: ServerHost.make('other.fixture.invalid'),
		icons: [],
		id: ServerId.make('other'),
		name: 'Other',
		status: 'Connected',
		tools: 1
	}
	const replacement = {...old, generation: ConnectionGeneration.make('replacement')}
	const held = {generation: old.generation, id: old.id, series: [{at: DateTime.makeUnsafe(0), calls: 14}]}
	const range = {
		count: 3,
		from: DateTime.makeUnsafe(0),
		sampledAt: DateTime.makeUnsafe(180_000),
		size: Duration.minutes(1),
		to: DateTime.makeUnsafe(180_000)
	}
	const row = serverRows([old], {range, report: [held]})[0]
	assert.strictEqual(row?.item.summary, 'Connected · 1 tool · 14 calls')
	assert.deepStrictEqual(
		Array.map(row?.trend ?? [], bucket => Option.getOrUndefined(bucket.value)),
		[96, 4]
	)
	const replaced = serverRows([replacement], {range, report: [held]})[0]
	assert.strictEqual(replaced?.item.summary, 'Connected · 1 tool')
	assert.isUndefined(replaced?.trend)
	assert.strictEqual(
		serverRows([replacement], {
			range,
			report: [{generation: replacement.generation, id: replacement.id, series: []}]
		})[0]?.item.summary,
		'Connected · 1 tool · 0 calls'
	)
	assert.strictEqual(
		serverRows([{...old, status: 'Not connected'}], {range, report: [held]})[0]?.item.summary,
		'1 tool last seen · 14 calls · other.fixture.invalid'
	)
})

it('keeps real bucket heights, clips the current extent and shows empty only for proven zero calls', () => {
	const size = Duration.minutes(15)
	const to = DateTime.makeUnsafe('2026-03-16T00:00:00Z')
	const range = {
		count: 96,
		from: DateTime.subtractDuration(to, Duration.hours(24)),
		sampledAt: DateTime.subtractDuration(to, Duration.minutes(5)),
		size,
		to
	}
	const values = seriesOf(range, Function.constant(1))
	assert.lengthOf(values, 96)
	assert.isTrue(Array.every(values, value => value === 1))
	const readings = bucketReadings(range, Array.map(values, Option.some))
	const full = readings[0]
	const partial = readings[95]
	assert.isDefined(full)
	assert.isDefined(partial)
	assert.closeTo(
		Duration.toMillis(DateTime.distance(partial.from, partial.time)) /
			Duration.toMillis(DateTime.distance(full.from, full.time)),
		2 / 3,
		0.0001
	)
	const chart = callsChart('24h', range, values)
	assert.strictEqual(chart.summary, 'Peak 1 · 15m buckets · Current bucket (partial)')
	assert.deepStrictEqual(chart.ruler, ['−24h', '−18h', '−12h', '−6h', 'now'])
	const point = Option.getOrThrow(Array.last(historyPoints(chart)))
	assert.strictEqual(point.at, DateTime.toEpochMillis(partial.from))
	assert.deepStrictEqual(pointReadout(point, 100).values, ['Calls 1'])
	const empty = callsChart('24h', range, seriesOf(range, Function.constant(0)))
	assert.strictEqual(empty.empty, 'No calls')
	assert.deepEqual(empty.readings, [])
})

it('gives a logo only to the server that really is that app or service, whatever its short id', () => {
	assert.isDefined(markOf({host: 'auth.mp281x.xyz'}))
	assert.isDefined(markOf({host: 'api.mobbin.com'}))
	assert.isDefined(markOf({host: 'app.dualos.ai'}))
	assert.isUndefined(markOf({host: 'auth.fixture.invalid'}))
	assert.isUndefined(markOf({host: 'mobbin.fixture.invalid'}))
	assert.isUndefined(markOf())
})
