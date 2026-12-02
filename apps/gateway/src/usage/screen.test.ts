import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Duration, Function, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {historyPoints, pointReadout} from '@deslop/components/chart'
import {AuthError} from '@deslop/runtime/shared/auth'

import {bucketReadings, callsChart, listWaits, readPane, seriesOf} from './screen.ts'

const outage = Cause.fail(AuthError.make({error: 'temporarily_unavailable', message: 'Unavailable'}))
const refusal = Cause.fail(AuthError.make({error: 'access_denied', message: 'Admin access required'}))
const inventory = AsyncResult.success(['server'])
const usage = AsyncResult.success(3)

it('a chart outage or refusal never withholds an authorized directory', () => {
	assert.deepEqual(readPane(inventory, 'MCP servers').value, ['server'])
	assert.deepEqual(readPane(AsyncResult.failure(outage), 'MCP usage'), {
		loading: false,
		problem: 'Couldn’t load MCP usage',
		retry: true,
		value: undefined
	})
	assert.deepEqual(readPane(AsyncResult.failureWithPrevious(refusal, {previous: Option.some(usage)}), 'MCP usage'), {
		loading: false,
		problem: 'Access denied · MCP usage',
		retry: false,
		value: undefined
	})
})

it('only the affected pane retains its stale sample, with Retry', () => {
	assert.deepEqual(readPane(AsyncResult.failureWithPrevious(outage, {previous: Option.some(usage)}), 'AI spend'), {
		loading: false,
		problem: 'Couldn’t refresh AI spend',
		retry: true,
		value: 3
	})
	const waiting = readPane(AsyncResult.initial<readonly string[]>(), 'AI keys')
	assert.isTrue(listWaits(waiting, readPane(AsyncResult.success([]), 'MCP servers')))
	assert.isFalse(listWaits(waiting, readPane(inventory, 'MCP servers')))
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
