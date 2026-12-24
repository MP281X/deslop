import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, Record, Struct, pipe} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'

import {FIX, appsOf, wallOf} from './apps.ts'

import {OperationKey, ServiceName, TraceId} from '#telemetry/contract.ts'
import {RouteIncident} from '#telemetry/notifications.ts'
import type {RangeFrame} from '#telemetry/range.ts'
import type {SlotUse} from '#telemetry/runs.ts'

const SLOT = 24 * 60_000
const NOW = DateTime.makeUnsafe(60 * SLOT)

// Runs of one route of Stash in one slot of the day, `times` its usual tenth of a second.
function use(name: string, at: number, runs: number, times: number) {
	const run = {duration: 100 * times, failed: false, id: at, start: at * SLOT}
	return {
		at,
		durationMs: Duration.millis(100 * times),
		failures: 0,
		key: OperationKey.make({app: AppName.make('stash'), name, runtime: 'server'}),
		newestFailure: Option.none(),
		runs,
		slowest: run,
		typicalMs: Duration.millis(100 * times)
	} satisfies SlotUse
}

function stash(uses: readonly SlotUse[], routes: readonly RouteIncident[] = []) {
	const frame = {
		counted: [],
		first: 0,
		last: 59,
		settled: {cutoff: 0, settledBefore: 60 * SLOT},
		slot: SLOT,
		uses,
		usual: Record.fromIterableWith(uses, found => [OperationKey.id(found.key), Option.some(Duration.millis(100))])
	} satisfies RangeFrame
	return pipe(
		appsOf(frame, routes, NOW),
		Array.findFirst(found => found.app === 'stash'),
		Option.getOrThrow
	)
}

const incident = RouteIncident.make({
	chainStart: Option.some(DateTime.makeUnsafe(57.5 * SLOT)),
	error: Option.some('SQLITE_FULL: database or disk is full'),
	failingSpan: Option.some('INSERT notes'),
	hourFailures: 7,
	hourRuns: 9,
	incident: true,
	name: 'notes.capture',
	open: true,
	runtime: 'server',
	service: ServiceName.make('@deslop/stash-server'),
	slow: false,
	slowRuns: 0,
	slowWindowRuns: 0,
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
	// A request held open on purpose is a wait.
	assert.strictEqual(stash([use('POST /mcp', 58, 30, 3)]).tile.health, 'fine')
})

it('calls an app broken while a route keeps failing, with its cause and the hours since it began', () => {
	const broken = stash([use('read', 58, 30, 1)], [incident])
	assert.deepStrictEqual(Struct.pick(broken.tile, ['cause', 'figure', 'health', 'words']), {
		cause: Option.some('Disk is full'),
		figure: '7',
		health: 'broken',
		words: 'runs failed'
	})
	assert.deepStrictEqual([broken.tile.hours[22]?.health, broken.tile.hours[23]?.health], ['fine', 'broken'])
	const recovered = RouteIncident.make({...Struct.pick(incident, Struct.keys(RouteIncident.fields)), open: false})
	assert.strictEqual(stash([use('read', 58, 30, 1)], [recovered]).tile.health, 'fine')
})

it('offers an agent only where one can be asked, once for each failure', () => {
	const broken = stash([], [incident])
	function action(asked: Parameters<typeof wallOf>[1]) {
		return pipe(
			wallOf([broken], asked).tiles,
			Array.flatMap(tile => Option.toArray(tile.action)),
			Array.map(Struct.pick(['done', 'id']))
		)
	}
	assert.deepStrictEqual(action(Option.none()), [])
	assert.deepStrictEqual(action(Option.some(Function.constFalse)), [{done: false, id: FIX}])
	assert.deepStrictEqual(action(Option.some(Function.constTrue)), [{done: true, id: FIX}])
})
