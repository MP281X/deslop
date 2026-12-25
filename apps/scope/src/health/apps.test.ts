import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Record, Struct, pipe} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'

import {appsOf} from './apps.ts'

import {CountedOperation, OperationKey, ServiceName, TraceId} from '#telemetry/contract.ts'
import {Incident, RouteIncident} from '#telemetry/notifications.ts'
import type {RangeFrame} from '#telemetry/range.ts'
import type {SlotUse} from '#telemetry/runs.ts'

const SLOT = 24 * 60_000
const NOW = DateTime.makeUnsafe(60 * SLOT)

// Runs of one route of Stash in one slot of the day, `times` its usual tenth of a second.
function use(name: string, at: number, runs: number, times: number) {
	return {
		at,
		key: OperationKey.make({app: AppName.make('stash'), name, runtime: 'server'}),
		runs,
		typicalMs: Duration.millis(100 * times)
	} satisfies SlotUse
}

// Stash after these runs, those in the day's last two slots being its last hour.
function stash(
	uses: readonly SlotUse[],
	told: Partial<Parameters<typeof appsOf>[1]> = {},
	runs: RangeFrame['counted'] = []
) {
	const frame = {
		counted: runs,
		first: 0,
		hour: Array.filter(uses, found => found.at >= 58),
		slot: SLOT,
		uses,
		usual: Record.fromIterableWith(uses, found => [OperationKey.id(found.key), Duration.millis(100)])
	} satisfies RangeFrame
	return pipe(
		appsOf(frame, {incidents: [], routes: [], ...told}, NOW),
		Array.findFirst(found => found.app === 'stash'),
		Option.getOrThrow
	)
}

// One time `notes.capture` kept failing, from one slot to another.
function incident(from: number, until: number, more: Partial<Incident> = {}) {
	return Incident.make({
		chainEnd: DateTime.makeUnsafe(until * SLOT),
		chainId: 0,
		chainStart: DateTime.makeUnsafe(from * SLOT),
		name: 'notes.capture',
		newest: true,
		open: false,
		runtime: 'server',
		service: ServiceName.make('@deslop/stash-server'),
		...more
	})
}

const route = RouteIncident.make({
	chainId: 0,
	chainStart: DateTime.makeUnsafe(57.5 * SLOT),
	error: Option.some('SQLITE_FULL: database or disk is full'),
	failingSpan: Option.some('INSERT notes'),
	hourFailures: 7,
	hourRuns: 9,
	name: 'notes.capture',
	open: true,
	runtime: 'server',
	service: ServiceName.make('@deslop/stash-server'),
	trace: Option.some(TraceId.make('00000000000000000000000000000001')),
	version: Option.none()
})

it('calls an app odd only when most of enough runs this last hour took far over their usual', () => {
	const slow = stash([use('read', 10, 50, 1), use('read', 58, 30, 3)]).tile
	assert.deepStrictEqual(Struct.pick(slow, ['figure', 'health', 'words']), {
		figure: '3×',
		health: 'odd',
		words: 'slower'
	})
	assert.strictEqual(slow.hours[23]?.health, 'odd')
	// Too few runs, one route among many, and a slow hour long past.
	assert.strictEqual(stash([use('read', 58, 5, 3)]).tile.health, 'fine')
	assert.strictEqual(stash([use('read', 58, 100, 1), use('sync', 58, 5, 40)]).tile.health, 'fine')
	assert.strictEqual(stash([use('read', 10, 30, 3), use('read', 58, 30, 1)]).tile.health, 'fine')
})

it('calls an app broken while a route keeps failing, with its cause and the hours since it began', () => {
	const broken = stash([use('read', 58, 30, 1)], {incidents: [incident(57.5, 58, {open: true})], routes: [route]})
	assert.deepStrictEqual(Struct.pick(broken.tile, ['cause', 'figure', 'health', 'words']), {
		cause: Option.some('Disk is full'),
		figure: '7',
		health: 'broken',
		words: 'runs failed'
	})
	assert.deepStrictEqual([broken.tile.hours[22]?.health, broken.tile.hours[23]?.health], ['fine', 'broken'])
})

// What an app ran of one route over the whole day.
function counted(app: string, name: string, count: number) {
	return {
		newestFailure: Option.none(),
		operation: CountedOperation.make({
			app: AppName.make(app),
			count,
			failures: 0,
			name,
			p50Ms: Duration.millis(100),
			p95Ms: Duration.millis(100),
			runtime: 'server',
			totalMs: Duration.millis(100 * count),
			usualMs: Option.none()
		}),
		slowest: {duration: 100, id: 1, start: 0}
	}
}

it('draws the runs of each hour, names the busiest first and leaves out what every app runs', () => {
	const tile = stash([use('read', 10, 20, 1), use('read', 30, 20, 1), use('read', 50, 40, 1)], {}, [
		counted('stash', 'read', 80),
		counted('stash', 'save', 20),
		...Array.map(['stash', 'trips', 'opm'], app => counted(app, 'GET /api/runtime', 900))
	]).tile
	assert.deepStrictEqual(
		Array.flatMap(tile.hours, (hour, at) => (hour.much > 0 ? [[at, hour.much]] : [])),
		[
			[4, 1],
			[12, 1],
			[20, 2]
		]
	)
	assert.deepStrictEqual(tile.counted, Option.some({label: 'Runs', peak: Option.some('40 an hour')}))
	assert.deepStrictEqual(tile.figure, '1,000')
	assert.deepStrictEqual(
		Array.map(tile.parts, part => [part.name, part.share, part.value]),
		[
			['read', 1, '80'],
			['save', 0.25, '20']
		]
	)
})

it('keeps the hours of a failure red once it is over', () => {
	const tile = stash([use('read', 58, 30, 1)], {
		// Across the turn of an hour, with one failure on either side, then a later one within its own.
		incidents: [incident(12.4, 12.6, {newest: false}), incident(20.2, 20.4)]
	}).tile
	assert.strictEqual(tile.health, 'fine')
	assert.deepStrictEqual(
		Array.flatMap(tile.hours, (hour, at) => (hour.health === 'broken' ? [at] : [])),
		[4, 5, 8]
	)
})
