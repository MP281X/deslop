import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Record, Schema, Struct, pipe} from 'effect'

import {Wall} from '@deslop/components/wall'

import {appsOf} from './apps.ts'

import {AppName, CountedOperation, OperationKey, ServiceName, TraceId} from '#telemetry/contract.ts'
import {Incident, RouteIncident} from '#telemetry/notifications.ts'
import type {RangeFrame} from '#telemetry/range.ts'
import type {HourUse} from '#telemetry/runs.ts'

const SLOT = 20 * 60_000
const NOW = DateTime.makeUnsafe(72 * SLOT)

// Runs of one route of Stash in the hour of one slot of the day, `times` its usual tenth of a second.
function use(name: string, at: number, runs: number, times: number) {
	return {
		at: Math.floor(at / 3),
		key: OperationKey.make({app: AppName.make('stash'), name, runtime: 'server'}),
		runs,
		typicalMs: Duration.millis(100 * times)
	} satisfies HourUse
}

// Stash after these runs.
function stash(
	uses: readonly HourUse[],
	told: Partial<Parameters<typeof appsOf>[1]> = {},
	runs: RangeFrame['counted'] = []
) {
	const frame = {
		counted: runs,
		cutoff: DateTime.makeUnsafe(0),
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
		error: Option.some('SQLITE_FULL: database or disk is full'),
		failedAt: DateTime.makeUnsafe(until * SLOT),
		failingSpan: Option.some('INSERT notes'),
		failures: 3,
		name: 'notes.capture',
		newest: true,
		open: false,
		runtime: 'server',
		service: ServiceName.make('@deslop/stash-server'),
		solved: false,
		trace: Option.some(TraceId.make('00000000000000000000000000000001')),
		version: Option.none(),
		...more
	})
}

const route = RouteIncident.make(Struct.assign(incident(69, 70, {open: true}), {hourFailures: 7, hourRuns: 9}))

it('calls an app odd only when most of enough runs this last hour took far over their usual', () => {
	const slow = stash([use('read', 12, 50, 1), use('read', 70, 30, 3)]).tile
	assert.deepStrictEqual(Struct.pick(slow, ['figure', 'health', 'words']), {
		figure: '3×',
		health: 'odd',
		words: 'slower'
	})
	assert.strictEqual(slow.hours[23]?.health, 'odd')
	// Too few runs, one route among many, and a slow hour long past.
	assert.strictEqual(stash([use('read', 70, 5, 3)]).tile.health, 'fine')
	assert.strictEqual(stash([use('read', 70, 100, 1), use('sync', 70, 5, 40)]).tile.health, 'fine')
	assert.strictEqual(stash([use('read', 12, 30, 3), use('read', 70, 30, 1)]).tile.health, 'fine')
})

it('calls an app broken while a route keeps failing, with its cause and the hours since it began', () => {
	const broken = stash([use('read', 70, 30, 1)], {incidents: [incident(69, 70, {open: true})], routes: [route]})
	assert.deepStrictEqual(Struct.pick(broken.tile, ['cause', 'figure', 'health', 'words']), {
		cause: Option.some('Disk is full'),
		figure: '7',
		health: 'broken',
		words: 'runs failed'
	})
	assert.deepStrictEqual([broken.tile.hours[22]?.health, broken.tile.hours[23]?.health], ['fine', 'broken'])
})

// What an app ran of one route over the whole day.
function counted(app: string, name: string, count: number, runtime: OperationKey['runtime'] = 'server') {
	return {
		key: OperationKey.make({app: AppName.make(app), name, runtime}),
		newestFailure: Option.none(),
		operation: CountedOperation.make({
			app: AppName.make(app),
			count,
			failures: 0,
			name,
			p50Ms: Duration.millis(100),
			p95Ms: Duration.millis(100),
			runtime,
			totalMs: Duration.millis(100 * count),
			usualMs: Option.none()
		}),
		slowest: {duration: 100, id: 1, start: 0}
	}
}

it('draws the runs of each hour, names the busiest first and leaves out what every app runs', () => {
	const tile = stash([use('read', 12, 20, 1), use('read', 36, 20, 1), use('read', 60, 40, 1)], {}, [
		counted('stash', 'read', 80),
		counted('trips', 'read', 5),
		// Its page's and its server's are one route.
		counted('stash', 'save', 15),
		counted('stash', 'save', 5, 'web'),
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

it('draws few runs apart from none, and a slow hour as high as it was slow', () => {
	const uneven = stash([
		use('read', 0, 1, 1),
		use('read', 36, 300, 1),
		use('read', 48, 300, 3),
		use('read', 60, 300, 1)
	])
	assert.deepStrictEqual(
		Array.flatMap(uneven.tile.hours, (hour, at) => (hour.much > 0 ? [[at, hour.much, hour.health]] : [])),
		[
			[0, 0.1, 'fine'],
			[12, 1, 'fine'],
			[16, 3, 'odd'],
			[20, 1, 'fine']
		]
	)
	assert.deepStrictEqual(
		Array.map(uneven.tile.measures, measure => [measure.words, measure.figure]),
		[['Peak time per run', '3× usual']]
	)
	assert.deepStrictEqual(
		[uneven.tile.hours[20]?.peak, uneven.tile.hours[20]?.value, uneven.tile.measures[0]?.hours[16]?.peak],
		[true, Option.some('300 runs'), true]
	)
})

it('stays broken once a failure is over, with its cause, until a newer release solves it', () => {
	const over = incident(60, 61, {failures: 5, solved: true})
	const standing = stash([use('read', 70, 30, 1)], {
		incidents: [incident(24, 25), incident(40, 41, {failures: 40}), over]
	})
	assert.deepStrictEqual(Struct.pick(standing.tile, ['cause', 'figure', 'health', 'past', 'words']), {
		cause: Option.some('Disk is full'),
		figure: '43',
		health: 'broken',
		past: Option.some(DateTime.makeUnsafe(41 * SLOT)),
		words: 'failed 1 Jan'
	})
	assert.strictEqual(standing.tile.hours[23]?.health, 'fine')
	assert.strictEqual(stash([use('read', 70, 30, 1)], {incidents: [over]}).tile.health, 'fine')
})

it('keeps the hours of a failure red once it is solved', () => {
	const tile = stash([use('read', 70, 30, 1)], {
		// Across the turn of an hour, with one failure on either side, then a later one within its own.
		incidents: [incident(14.9, 15.1, {newest: false, solved: true}), incident(24.3, 24.5, {solved: true})]
	}).tile
	assert.strictEqual(tile.health, 'fine')
	assert.deepStrictEqual(
		Array.flatMap(tile.hours, (hour, at) => (hour.health === 'broken' ? [at] : [])),
		[4, 5, 8]
	)
})

it('keeps idle walls equal across ticks within the same displayed minute', () => {
	const frame = {
		counted: [],
		cutoff: DateTime.makeUnsafe(0),
		uses: [use('read', 12, 20, 1)],
		usual: {}
	} satisfies RangeFrame
	const sameWall = Schema.toEquivalence(Wall)
	assert.isTrue(
		sameWall(
			Wall.make({tiles: Array.map(appsOf(frame, {incidents: [], routes: []}, NOW), Struct.get('tile'))}),
			Wall.make({
				tiles: Array.map(
					appsOf(
						{...frame, cutoff: DateTime.add(frame.cutoff, {seconds: 24})},
						{incidents: [], routes: []},
						DateTime.add(NOW, {seconds: 24})
					),
					Struct.get('tile')
				)
			})
		)
	)
})

it('labels the first and last slots from the same cutoff as their runs', () => {
	const cutoff = DateTime.makeUnsafe(47 * 60_000)
	const hours = pipe(
		appsOf(
			{counted: [], cutoff, uses: [use('read', 12, 20, 1)], usual: {}},
			{incidents: [], routes: []},
			DateTime.add(cutoff, {hours: 24})
		),
		Array.findFirst(found => found.app === 'stash'),
		Option.getOrThrow
	).tile.hours
	assert.deepStrictEqual(hours[0]?.at, Option.some(cutoff))
	assert.deepStrictEqual(hours[23]?.at, Option.some(DateTime.add(cutoff, {hours: 23})))
})
