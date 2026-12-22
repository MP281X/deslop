import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, Predicate, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {savedRead} from '@deslop/runtime/client/snapshot'

import {appsOf, lengthOf, machineLine, openedOn, opensOn, troubleAnswer} from './screen.ts'

import {AppId, InventoryItem, InventoryWatch, ItemId, ProcessLabel, ProcessTrack, UnitId} from '#inventory/contract.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN, listRow} from '#inventory/shared.ts'
import {boardOf} from '#machine/screen.ts'
import {AppStarts, AppStop} from '#metrics/contract.ts'
import {programLabel, programsOf} from '#processes/shared.ts'

const NOW = DateTime.makeUnsafe('2026-12-22T12:00:00Z')
const BOARD = boardOf({disks: [], error: Option.none(), points: [], stale: false, time: NOW}, '1h')

function service(name: string) {
	return InventoryItem.make({
		active: true,
		detail: '',
		id: ItemId.make(`user:deslop-${name}.service`),
		kind: 'service',
		name: UnitId.make(`deslop-${name}.service`),
		processes: Option.some([]),
		running: true,
		scope: Option.some('user'),
		started: Option.some(DateTime.subtract(NOW, {days: 3})),
		state: 'running',
		url: Option.none()
	})
}

function track(key: string, name: string, memory: number) {
	return ProcessTrack.make({
		cpu: Option.some(1),
		key: `executable:instance:${key}`,
		label: ProcessLabel.make({detail: '', name}),
		memory
	})
}

function watched(...items: readonly InventoryItem[]) {
	return InventoryWatch.make({
		host: Option.some('orion.example.net'),
		rows: Array.map(items, item => listRow({exposures: [], item, listeners: []})),
		scopeOrigin: Option.none(),
		sources: [],
		time: NOW
	})
}

function inventory(...items: readonly InventoryItem[]) {
	return AsyncResult.success(watched(...items))
}

function startsOf(name: string, count: number) {
	return AsyncResult.success(
		AppStarts.make({
			apps: [
				{
					at: Array.makeBy(count, index => DateTime.subtract(NOW, {minutes: 10 * Number.increment(index)})),
					id: AppId.make(`service:user:deslop-${name}.service`),
					stops: []
				}
			],
			error: Option.none(),
			time: NOW
		})
	)
}

function look(starts: ReturnType<typeof startsOf>) {
	return {board: BOARD, failures: Option.none(), now: NOW, scopeOrigin: Option.none(), starts}
}

const failedJob = InventoryItem.make({
	detail: '',
	failure: Option.some({at: Option.some(DateTime.subtract(NOW, {hours: 3})), reason: 'Exited with code 1'}),
	health: 'error',
	id: ItemId.make('user:backup.service'),
	kind: 'service',
	name: UnitId.make('backup.service'),
	next: Option.some(DateTime.add(NOW, {hours: 1})),
	scheduled: Option.some(true),
	scope: Option.some('user'),
	state: 'failed',
	url: Option.none()
})

it('opens on what needs the person once the restarts are known, and on the machine when nothing does', () => {
	const rows = inventory(service('scope'), service('trips'))
	assert.deepStrictEqual(opensOn(rows, AsyncResult.initial(), NOW), Option.none())
	assert.deepStrictEqual(
		opensOn(rows, startsOf('trips', 4), NOW),
		Option.some(ItemId.make('user:deslop-trips.service'))
	)
	// A saved list decides nothing while the live one is on its way.
	assert.deepStrictEqual(
		Array.map([true, false], waiting =>
			opensOn(savedRead(watched(service('trips')), NOW, {waiting}), startsOf('trips', 1), NOW)
		),
		[Option.none(), Option.some(ItemId.make('machine'))]
	)
	// A lone restart is an update.
	assert.deepStrictEqual(opensOn(rows, startsOf('trips', 1), NOW), Option.some(ItemId.make('machine')))
	// A service in a loop now comes before a job that waits for its next run.
	assert.deepStrictEqual(
		opensOn(inventory(service('trips'), failedJob), startsOf('trips', 4), NOW),
		Option.some(ItemId.make('user:deslop-trips.service'))
	)
})

it('lets the live reads replace a page a saved list opened on, only for an app that needs the person', () => {
	const trips = ItemId.make('user:deslop-trips.service')
	const saved = openedOn(
		{opened: Option.none(), settled: false},
		{inventory: savedRead(watched(service('trips')), NOW, {waiting: false}), now: NOW, starts: AsyncResult.initial()}
	)
	assert.deepStrictEqual(saved, {opened: Option.some(ItemId.make('machine')), settled: false})
	// The live list alone decides nothing yet, and leaves the page in place.
	const inventoryRead = inventory(service('trips'))
	const listed = openedOn(saved, {inventory: inventoryRead, now: NOW, starts: AsyncResult.initial()})
	assert.deepStrictEqual(listed, saved)
	// Nor does a journal that could not be read.
	const unread = AsyncResult.success(AppStarts.make({apps: [], error: Option.some('No journal'), time: NOW}))
	assert.deepStrictEqual(openedOn(listed, {inventory: inventoryRead, now: NOW, starts: unread}), saved)
	const settled = openedOn(listed, {inventory: inventoryRead, now: NOW, starts: startsOf('trips', 4)})
	assert.deepStrictEqual(settled, {opened: Option.some(trips), settled: true})
	// From then on nothing moves it, and an app that recovered keeps its page.
	assert.deepStrictEqual(openedOn(settled, {inventory: inventoryRead, now: NOW, starts: startsOf('trips', 1)}), settled)
	assert.deepStrictEqual(
		openedOn(
			{opened: Option.some(trips), settled: false},
			{inventory: inventoryRead, now: NOW, starts: startsOf('trips', 1)}
		),
		settled
	)
})

it('leads with what needs the person and says why in one sentence', () => {
	const apps = appsOf(inventory(service('scope'), failedJob, service('trips')), look(startsOf('trips', 4)))
	assert.deepStrictEqual(
		Array.map(apps, entry => [entry.title, Option.getOrUndefined(entry.line)]),
		[
			['Trips', 'Restarted 4 times this hour'],
			['backup', 'Failed 3 hours ago, exited with code 1'],
			['Scope', 'Up 3 days']
		]
	)
	assert.deepStrictEqual(machineLine(apps), Option.some('1 of 2 services and 1 job need you'))
	assert.deepStrictEqual(machineLine(Array.filter(apps, entry => !entry.needs)), Option.none())
})

it('says a length in its largest whole unit', () => {
	assert.deepStrictEqual(
		Array.map([Duration.seconds(5), Duration.minutes(59), Duration.minutes(60), Duration.hours(49)], lengthOf),
		['1 minute', '59 minutes', '1 hour', '2 days']
	)
})

it('counts a program’s processes as one row with the memory they hold together', () => {
	const programs = programsOf([track('1', 'git', 5e6), track('2', 'claude', 200e6), track('3', 'claude', 300e6)])
	assert.deepStrictEqual(
		Array.map(programs, program => [programLabel(program), program.memory]),
		[
			['Claude Code × 2', 500e6],
			['Git', 5e6]
		]
	)
})

it('answers with what ended the runs of an app that keeps restarting', () => {
	const [trips, backup] = appsOf(inventory(service('trips'), failedJob), look(startsOf('trips', 4)))
	if (Predicate.isUndefined(trips) || Predicate.isUndefined(backup)) return assert.fail('Expected two rows')
	const updated = AppStop.make({at: NOW, memory: Option.none(), ran: Option.none(), reason: STOPPED_CLEAN})
	const restarts = [NOW]
	const killed = AppStop.make(Struct.assign(updated, {reason: OUT_OF_MEMORY}))
	assert.deepStrictEqual(
		troubleAnswer(trips, {restarts, stops: [updated, killed]}),
		Option.some('restarted 4 times this hour, out of memory')
	)
	assert.deepStrictEqual(troubleAnswer(trips, {restarts, stops: []}), Option.some('restarted 4 times this hour'))
	// It never came back from this end, so it is not what restarted it.
	assert.deepStrictEqual(
		troubleAnswer(trips, {restarts: [DateTime.subtract(NOW, {minutes: 10})], stops: [killed]}),
		Option.some('restarted 4 times this hour')
	)
	assert.deepStrictEqual(
		troubleAnswer(backup, {restarts, stops: [killed]}),
		Option.some('failed 3 hours ago, exited with code 1')
	)
})
