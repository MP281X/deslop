import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Record, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'

import {appsOf} from './apps.ts'

import {AppName, OperationKey, ServiceName, TraceId} from '#telemetry/contract.ts'
import {Incident} from '#telemetry/incidents.ts'
import type {Day, HourUse} from '#telemetry/quarters.ts'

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
function stash(uses: readonly HourUse[], incidents: readonly Incident[] = []) {
	const day = {
		from: DateTime.makeUnsafe(0),
		uses,
		usual: Record.fromIterableWith(uses, found => [OperationKey.id(found.key), Duration.millis(100)])
	} satisfies Day
	return pipe(
		appsOf(day, incidents, [], NOW),
		Array.findFirst(found => found.app === 'stash'),
		Option.getOrThrow
	)
}

// One time `notes.capture` kept failing, from one slot to another.
function incident(from: number, until: number, more: Partial<Incident> = {}) {
	return Incident.make({
		chainEnd: DateTime.makeUnsafe(until * SLOT),
		chainStart: DateTime.makeUnsafe(from * SLOT),
		clean: 0,
		error: Option.some('SQLITE_FULL: database or disk is full'),
		failedAt: DateTime.makeUnsafe(until * SLOT),
		failingSpan: 'INSERT notes',
		failures: 3,
		firstSpan: 'INSERT notes',
		name: 'notes.capture',
		needed: 3,
		open: false,
		runtime: 'server',
		sender: ServiceName.make('@deslop/stash-server'),
		service: ServiceName.make('@deslop/stash-server'),
		side: 'server',
		state: 'failing',
		trace: Option.some(TraceId.make('00000000000000000000000000000001')),
		updated: false,
		version: Option.none(),
		...more
	})
}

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
	const broken = stash([use('read', 70, 30, 1)], [incident(69, 70, {failures: 7, open: true})])
	assert.deepStrictEqual(Struct.pick(broken.tile, ['cause', 'figure', 'health', 'words']), {
		cause: Option.some('Disk is full'),
		figure: '7',
		health: 'broken',
		words: `failed since ${inZone(DateTime.makeUnsafe(69 * SLOT), 'minute')}`
	})
	assert.deepStrictEqual([broken.tile.hours[22]?.health, broken.tile.hours[23]?.health], ['fine', 'broken'])
})

it('draws the runs of each hour, names the busiest first and leaves out what every app runs', () => {
	const tile = stash([
		use('read', 12, 20, 1),
		use('save', 36, 15, 1),
		// Its page's and its server's are one route.
		{...use('save', 36, 5, 1), key: OperationKey.make({app: AppName.make('stash'), name: 'save', runtime: 'web'})},
		use('read', 60, 60, 1),
		...Array.map(['stash', 'trips', 'opm'], app => ({
			...use('GET /api/runtime', 48, 900, 1),
			key: OperationKey.make({app: AppName.make(app), name: 'GET /api/runtime', runtime: 'server'})
		}))
	]).tile
	assert.deepStrictEqual(
		Array.flatMap(tile.hours, (hour, at) => (hour.much > 0 ? [[at, hour.much]] : [])),
		[
			[4, 0.33],
			[12, 0.33],
			[16, 15],
			[20, 1]
		]
	)
	assert.deepStrictEqual(tile.counted, Option.some({label: 'Runs', peak: Option.some('900 an hour')}))
	assert.deepStrictEqual(tile.figure, '1,000')
	assert.deepStrictEqual(
		Array.map(tile.parts, part => [part.name, part.share, part.value]),
		[
			['read', 1, '80'],
			['save', 0.25, '20']
		]
	)
})

it('draws few runs apart from none, and how slow an hour was apart from how busy', () => {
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
			[16, 1, 'odd'],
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

it('stays broken once a failure is over, with its cause, while nothing says it is', () => {
	const over = incident(60, 61, {failures: 5, state: 'solved'})
	const standing = stash([use('read', 70, 30, 1)], [incident(24, 25), incident(40, 41, {failures: 40}), over])
	assert.deepStrictEqual(Struct.pick(standing.tile, ['cause', 'figure', 'health', 'past', 'words']), {
		cause: Option.some('Disk is full'),
		figure: '43',
		health: 'broken',
		past: Option.some(DateTime.makeUnsafe(41 * SLOT)),
		words: `failed since ${inZone(DateTime.makeUnsafe(24 * SLOT), 'minute')}`
	})
	assert.strictEqual(standing.tile.hours[23]?.health, 'fine')
	assert.strictEqual(stash([use('read', 70, 30, 1)], [over]).tile.health, 'fine')
})

it('counts what still has to pass once an update may have fixed it, under anything that still fails', () => {
	const maybe = incident(60, 61, {clean: 1, state: 'unproven', updated: true})
	const tile = stash([use('read', 70, 30, 3)], [maybe]).tile
	assert.deepStrictEqual(Struct.pick(tile, ['brief', 'cause', 'figure', 'health', 'past', 'words']), {
		brief: Option.some('Maybe fixed'),
		cause: Option.some('Disk is full'),
		figure: '1/3',
		health: 'odd',
		past: Option.some(DateTime.makeUnsafe(61 * SLOT)),
		words: 'clean runs since the update'
	})
	assert.deepStrictEqual(stash([], [incident(60, 61, {state: 'unproven'})]).tile.brief, Option.some('Works again'))
	assert.strictEqual(stash([], [maybe, incident(24, 25)]).tile.health, 'broken')
})

it('keeps the hours of a failure red once it is solved', () => {
	const tile = stash(
		[use('read', 70, 30, 1)],
		// Across the turn of an hour, with one failure on either side, then a later one within its own.
		[incident(14.9, 15.1, {state: 'solved'}), incident(24.3, 24.5, {state: 'solved'})]
	).tile
	assert.strictEqual(tile.health, 'fine')
	assert.deepStrictEqual(
		Array.flatMap(tile.hours, (hour, at) => (hour.health === 'broken' ? [at] : [])),
		[4, 5, 8]
	)
})
