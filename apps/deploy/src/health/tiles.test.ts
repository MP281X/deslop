import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, HashMap, Option, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'

import {familyOf, pastOf, standsOf} from './tiles.ts'
import type {Reads} from './tiles.ts'
import {assess} from './trouble.ts'

import {AppId, InventoryItem, ItemId} from '#inventory/contract.ts'
import {AppSample, Sample} from '#metrics/contract.ts'
import type {HistoryRead} from '#metrics/contract.ts'

const NOW = DateTime.makeUnsafe('2026-12-22T12:00:00Z')
const SECOND = Duration.seconds(1)

function service(name: string, fields: {readonly running?: boolean; readonly scheduled?: DateTime.Utc} = {}) {
	const isJob = Option.fromUndefinedOr(fields.scheduled)
	return InventoryItem.make({
		active: true,
		app: pipe(
			name,
			String.replace('deslop-', ''),
			Option.liftPredicate(() => Option.isNone(isJob) && name !== 'deslop-deploy-caddy')
		),
		id: ItemId.make(`user:${name}.service`),
		kind: 'service',
		name: `${name}.service`,
		next: isJob,
		running: fields.running ?? Option.isNone(isJob),
		scheduled: Option.isSome(isJob),
		started: Option.some(DateTime.subtract(NOW, {days: 3})),
		state: 'running'
	})
}

function container(name: string, index: number) {
	return InventoryItem.make({
		active: true,
		id: ItemId.make(`docker:${index}`),
		kind: 'container',
		name,
		running: true,
		started: Option.some(DateTime.subtract(NOW, {hours: 5})),
		state: 'running'
	})
}

// An hour of the machine, so many hours ago, in which Trips used this share of the processor.
function hour(back: number, cpu: number, trips: number, others: readonly AppSample[] = []) {
	return Sample.make({
		apps: Option.some([
			AppSample.make({cpu: Option.some(trips), id: AppId.make('service:user:deslop-trips.service'), memory: 50e6}),
			...others
		]),
		cpu: Option.some(cpu),
		measured: SECOND,
		memoryTotal: 100,
		memoryUsed: 60,
		since: DateTime.subtract(NOW, {hours: back, minutes: 30}),
		step: Duration.minutes(15),
		storageUsed: Option.some(700),
		time: DateTime.subtract(NOW, {hours: back, minutes: 10})
	})
}

function screen(
	items: readonly InventoryItem[],
	reads: Partial<Reads & Parameters<typeof assess>[1]> = {},
	samples = [hour(2, 10, 1), hour(0, 20, 1)]
) {
	return Array.map(
		standsOf(
			{
				causes: {},
				errors: [],
				history: {
					disks: [{total: 1000, used: 720}],
					error: Option.none(),
					latest: Array.last(samples),
					load: [],
					slots: Array.map(samples, Option.some),
					stale: false,
					time: NOW
				},
				past: Option.none(),
				pressure: {disk: Option.none(), memory: Option.none()},
				rows: assess(
					{errors: [], exposures: [], host: 'orion', items},
					{now: NOW, releases: {}, starts: [], troubles: HashMap.empty(), ...reads}
				),
				...reads
			},
			familyOf
		),
		Struct.get('tile')
	)
}

it('stands the machine and each app beside one tile of the helpers, the ones of a kind together', () => {
	const tiles = screen([
		service('deslop-trips'),
		service('deslop-deploy-caddy'),
		service('deslop-trips-update', {scheduled: DateTime.add(NOW, {hours: 2})}),
		service('deslop-stash-update', {scheduled: DateTime.add(NOW, {hours: 1})}),
		container('sandbox-3f1c2a90-5a47-49fa-a4e6-3df5c6912345', 1),
		container('sandbox-8cc302d1-07a1-45e8-b1a6-10d545f12345', 2),
		container('dual1025-up024', 3)
	])
	assert.deepStrictEqual(
		pipe(
			tiles,
			Array.filter(tile => Option.isNone(tile.within)),
			Array.map(tile => [tile.name, tile.figure, tile.words])
		),
		[
			['Machine', '15\u00A0%', 'CPU'],
			['Trips', '3', 'days up'],
			['Helpers', '4', 'helpers']
		]
	)
	assert.deepStrictEqual(
		pipe(
			tiles,
			Array.filter(tile => Option.isSome(tile.within)),
			Array.map(tile => [tile.name, tile.figure, tile.health])
		),
		[
			['dual1025-up024', '5', 'fine'],
			['Proxy', '3', 'fine'],
			['sandbox', '2', 'fine'],
			['Updates', inZone(DateTime.add(NOW, {hours: 1}), 'minute'), 'fine']
		]
	)
})

it('gives the machine its levels as bars, then who uses the most memory, each against the first of them', () => {
	const small = Array.makeBy(5, index => container(`small${index}`, index))
	const others = Array.makeBy(5, index =>
		AppSample.make({cpu: Option.some(1), id: AppId.make(`container:${index}`), memory: 25e6 - index * 1e6})
	)
	const [machine, trips] = screen([service('deslop-trips'), service('idle'), ...small], {}, [hour(0, 10, 1, others)])
	assert.deepStrictEqual(
		Array.map(machine?.parts ?? [], part => [part.name, part.value, part.share, part.apart]),
		[
			['Memory', '60\u00A0%', 0.6, false],
			['Disk', '72\u00A0%', 0.72, false],
			['Trips', '50\u00A0MB', 1, true],
			['small0', '25\u00A0MB', 0.5, false],
			['small1', '24\u00A0MB', 0.48, false],
			['small2', '23\u00A0MB', 0.46, false],
			['small3', '22\u00A0MB', 0.44, false]
		]
	)
	assert.deepStrictEqual(machine?.measures, [])
	// An app says each of its numbers over its own day, and the wall's day is one of them.
	assert.deepStrictEqual(
		Array.map(trips?.measures ?? [], measure => [measure.words, measure.figure]),
		[
			['Memory', '50\u00A0MB'],
			['CPU', '1\u00A0%']
		]
	)
	assert.deepStrictEqual(trips?.measures[1]?.hours, trips?.hours)
	assert.deepStrictEqual(
		Array.flatMap(Option.toArray(Option.fromUndefinedOr(trips)), tile =>
			Array.map(tile.measures, measure => Tile.counts(tile, measure))
		),
		[false, true]
	)
})

it('reddens a broken app from the hour it went down, marks its release, and takes a broken helper out of its tile', () => {
	const trips = service('deslop-trips')
	const backup = service('backup')
	const down = {reason: 'Exited with code 1', restarts: Option.none(), since: DateTime.subtract(NOW, {minutes: 130})}
	const tiles = screen([trips, backup, service('deslop-stash')], {
		causes: {[trips.id]: 'The disk is full'},
		releases: {trips: {at: DateTime.subtract(NOW, {minutes: 190}), confirmed: true, version: '0.1.7'}},
		troubles: HashMap.make([trips.id, down], [backup.id, down])
	})
	const app = pipe(
		tiles,
		Array.findFirst(tile => tile.name === 'Trips'),
		Option.getOrThrow
	)
	assert.deepStrictEqual(
		[app.health, app.figure, app.words, app.cause],
		['broken', '2', 'hours down', Option.some('The disk is full')]
	)
	assert.deepStrictEqual(
		pipe(
			app.hours,
			Array.takeRight(4),
			Array.map(found => [found.health, Option.isSome(found.label)])
		),
		[
			['fine', true],
			['broken', false],
			['broken', false],
			['broken', false]
		]
	)
	assert.deepStrictEqual(
		Array.map(tiles, tile => [tile.name, tile.health]),
		[
			['Machine', 'fine'],
			['Stash', 'fine'],
			['Trips', 'broken'],
			['backup', 'odd']
		]
	)
})

it('leads with an app that crashed and came back, red in the hour of the crash alone', () => {
	const crash = {
		at: DateTime.subtract(NOW, {minutes: 130}),
		memory: Option.none(),
		ran: Option.none(),
		reason: 'Killed, out of memory'
	}
	const crashes = [crash, {...crash, at: DateTime.subtract(NOW, {days: 2})}]
	const [, app] = screen([service('deslop-trips')], {starts: [{app: 'trips', at: [], crashes, stops: []}]})
	assert.deepStrictEqual(
		[app?.health, app?.past, app?.figure, app?.cause],
		['broken', Option.some(crash.at), '2', Option.some('Killed, out of memory')]
	)
	assert.deepStrictEqual(
		Array.flatMap(app?.hours ?? [], (found, at) => (found.health === 'broken' ? [at] : [])),
		[21]
	)
})

it('draws an app’s hours against its own usual one and leaves an hour nobody measured empty', () => {
	const tiles = screen([service('deslop-trips')], {}, [
		...Array.map([5, 4, 3, 2], back => hour(back, 10, 1)),
		hour(0, 10, 3)
	])
	assert.deepStrictEqual(
		pipe(tiles[1]?.hours ?? [], Array.takeRight(6), Array.map(Struct.get('much'))),
		[1, 1, 1, 1, 0, 2.9]
	)
	assert.deepStrictEqual(
		[tiles[1]?.hours[23]?.peak, tiles[1]?.hours[23]?.value, tiles[1]?.measures[0]?.hours[23]?.value],
		[true, Option.some('3\u00A0%'), Option.some('50\u00A0MB')]
	)
})

it('puts what the machine runs out of before the rest, with why', () => {
	const [machine] = screen([], {pressure: {disk: Option.some('Full in about 5h'), memory: Option.none()}})
	assert.deepStrictEqual(
		[machine?.health, machine?.words, machine?.cause],
		['odd', 'disk', Option.some('Full in about 5h')]
	)
	assert.deepStrictEqual(Array.map(machine?.parts ?? [], Struct.get('name')), ['CPU', 'Memory'])
	const [both] = screen([], {pressure: {disk: Option.some('Full in about 5h'), memory: Option.some('97 % for 10m')}})
	assert.deepStrictEqual(both?.cause, Option.some('97 % for 10m · Disk: Full in about 5h'))
})

function fourHours(time: DateTime.Utc, slots: HistoryRead['slots']) {
	return Option.some(
		pastOf(
			{disks: [], error: Option.none(), latest: Option.none(), load: [], slots, stale: false, time},
			Duration.hours(4)
		)
	)
}

it('draws a range as shares of its peak, with a gap where nobody looked, its release and the steps since it went down', () => {
	const trips = service('deslop-trips', {running: false})
	const past = fourHours(NOW, [
		Option.some(hour(3, 10, 4)),
		Option.none(),
		Option.some(hour(1, 10, 1)),
		Option.some(hour(0, 10, 0))
	])
	const [machine, app] = screen([trips], {
		past,
		releases: {trips: {at: DateTime.subtract(NOW, {minutes: 150}), confirmed: true, version: '0.1.7'}},
		troubles: HashMap.make([
			trips.id,
			{reason: 'Exited with code 1', restarts: Option.none(), since: DateTime.subtract(NOW, {minutes: 30})}
		])
	})
	assert.deepStrictEqual(
		Option.map(app?.timeline ?? Option.none(), found => [
			Array.map(found.charts, Struct.get('label')),
			// It is down, so it uses nothing now.
			Array.flatMap(found.charts, chart => Option.toArray(chart.now)),
			found.charts[1]?.peak,
			found.charts[1]?.steps,
			found.marks,
			found.troubled,
			found.up
		]),
		Option.some([
			['Memory', 'CPU'],
			[],
			'4\u00A0%, 1h average',
			[Option.some(100), Option.none(), Option.some(25), Option.some(0)],
			[{at: 1, label: 'Release'}],
			[3],
			Option.none()
		])
	)
	assert.deepStrictEqual([app?.hours, app?.measures, machine?.parts], [[], [], []])
	// The machine's stand against the whole of it.
	assert.deepStrictEqual(
		Option.map(machine?.timeline ?? Option.none(), found => found.charts[1]?.steps),
		Option.some([Option.some(60), Option.none(), Option.some(60), Option.some(60)])
	)
})

it('never puts the peak of a range under what it stands at now', () => {
	const slots = Array.makeBy(4, back => Option.some(hour(3 - back, 10, 1)))
	const [, app] = screen([service('deslop-trips')], {past: fourHours(NOW, slots)}, [hour(0, 20, 3)])
	assert.deepStrictEqual(
		Option.map(app?.timeline ?? Option.none(), found =>
			Array.map(found.charts, chart => [Option.getOrThrow(chart.now), chart.peak])
		),
		Option.some([
			['50\u00A0MB', '50\u00A0MB'],
			['3\u00A0%', '3\u00A0%']
		])
	)
})

it('keeps what happened at the edges of a range on its first and last step, and leaves out what came before', () => {
	const trips = service('deslop-trips')
	const read = DateTime.add(NOW, {minutes: 30})
	function marksOf(at: DateTime.Utc) {
		const [, app] = screen([trips], {
			past: fourHours(read, [Option.none(), Option.none(), Option.none(), Option.none()]),
			releases: {trips: {at, confirmed: true, version: '0.1.7'}},
			troubles: HashMap.make([trips.id, {reason: 'Exited with code 1', restarts: Option.none(), since: at}])
		})
		return Option.map(app?.timeline ?? Option.none(), found => [
			Array.map(found.marks, Struct.get('at')),
			found.troubled
		])
	}
	assert.deepStrictEqual(marksOf(DateTime.subtract(read, {minutes: 239})), Option.some([[0], [0, 1, 2, 3]]))
	assert.deepStrictEqual(marksOf(DateTime.add(read, {seconds: 1})), Option.some([[3], [3]]))
	assert.deepStrictEqual(marksOf(DateTime.subtract(read, {minutes: 241})), Option.some([[], [0, 1, 2, 3]]))
})

it('says memory as last read, its peak in this clock hour when that is now, and the last average where the apps were missed', () => {
	function memoryOf(apps: ReturnType<typeof hour>['apps']) {
		const read = Sample.make(Struct.assign(hour(0, 10, 1), {apps}))
		const [, trips] = screen([service('deslop-trips')], {
			history: {
				disks: [],
				error: Option.none(),
				latest: Option.some(read),
				load: [],
				slots: [Option.some(hour(0, 10, 1))],
				stale: false,
				time: NOW
			}
		})
		const memory = trips?.measures[0]
		return [memory?.figure, Option.flatMap(Option.fromUndefinedOr(memory?.hours[23]), Struct.get('at'))]
	}
	const app = AppSample.make({cpu: Option.none(), id: AppId.make('service:user:deslop-trips.service'), memory: 300e6})
	assert.deepStrictEqual(memoryOf(Option.some([app])), ['300\u00A0MB', Option.some(NOW)])
	assert.strictEqual(memoryOf(Option.none())[0], '50\u00A0MB')
})
