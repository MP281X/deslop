import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Struct} from 'effect'

import type {Observation} from './policy.ts'
import {persistentStops, observations, changes, notification, settled} from './policy.ts'

import {InventoryItem, ItemId, Snapshot, SourceRead, UnitId} from '#inventory/contract.ts'

const failure = Option.some({at: Option.some(DateTime.makeUnsafe(0)), reason: 'Exited with code 1'})
const service = InventoryItem.make({
	detail: '',
	failure,
	health: 'error',
	id: ItemId.make('user:deslop-deploy-caddy.service'),
	kind: 'service',
	name: UnitId.make('deslop-deploy-caddy.service'),
	running: false,
	scope: Option.some('user'),
	state: 'failed',
	url: Option.none()
})

function observed(time: number, item: InventoryItem, options: {readonly stale: boolean}) {
	return persistentStops(
		Snapshot.make({
			items: [item],
			sources: [
				SourceRead.make({error: Option.liftPredicate('unavailable', () => options.stale), name: 'User services'})
			],
			time: DateTime.makeUnsafe(time)
		})
	)
}

it('opens an unexpectedly stopped service after five minutes, not a recently failed or recovered one', () => {
	assert.deepStrictEqual(observed(299_999, service, {stale: false}), [])
	assert.deepStrictEqual(observed(300_000, service, {stale: false}), [
		{id: service.id, name: 'deploy-caddy', stoppedAt: DateTime.makeUnsafe(0)}
	])
	assert.deepStrictEqual(observed(300_000, {...service, running: true}, {stale: false}), [])
	assert.deepStrictEqual(
		observed(300_000, {...service, failure: Option.none(), health: 'quiet', state: 'inactive'}, {stale: false}),
		[]
	)
	assert.deepStrictEqual(observed(300_000, {...service, scheduled: Option.some(true)}, {stale: false}), [])
	assert.deepStrictEqual(observed(300_000, service, {stale: true}), [])
})

function series(previous: readonly Observation[], first: number, last: number, use: number) {
	return Array.reduce(Array.range(first, last), previous, (current, index) => {
		const time = DateTime.makeUnsafe(index * 15_000)
		return observations(
			current,
			Snapshot.make({
				items: [service],
				sources: [SourceRead.make({error: Option.none(), name: 'User services'})],
				time
			}),
			{disks: [], point: Option.some({cpu: Option.some(use), memoryTotal: 100, memoryUsed: use, time})}
		)
	})
}

it('groups sustained failures and pressure per device, silences repeats and quietly rearms after recovery', () => {
	const brief = series([], 0, 19, 96)
	assert.isEmpty(changes(brief, []))
	const high = series(brief, 20, 20, 96)
	const events = changes(high, [])
	assert.strictEqual(events.length, 3)
	if (!Array.isArrayNonEmpty(events)) return assert.fail('Missing alert')
	const alert = notification(events)
	assert.include(alert.aps.alert.body, 'CPU 96%')
	assert.include(alert.aps.alert.body, 'RAM 96%')
	assert.strictEqual(alert.body.item, service.id)
	const open = Array.map(events, Struct.get('key'))
	assert.isEmpty(changes(series(high, 21, 30, 96), open))
	const cooling = series(high, 21, 28, 69)
	assert.isEmpty(changes(cooling, open))
	const recovered = changes(series(cooling, 29, 29, 69), open)
	assert.strictEqual(recovered.length, 2)
	assert.isTrue(Array.every(recovered, Struct.get('recovered')))
	assert.isEmpty(changes(series(high, 21, 60, 85), open))
})

it('breaks resource windows on a gap or a clock reversal', () => {
	const high = series([], 0, 19, 95)
	assert.strictEqual(changes(series(high, 31, 31, 95), []).length, 1)
	assert.isEmpty(changes(series(high, 1, 1, 95), []))
})

it('requires two minutes of confirmed running service before closing a delivered failure', () => {
	const running = {
		...service,
		active: true,
		failure: Option.none(),
		health: 'quiet' as const,
		running: true,
		state: 'running'
	}
	function sample(previous: readonly Observation[], index: number, error: Option.Option<string>) {
		return observations(
			previous,
			Snapshot.make({
				items: [running],
				sources: [SourceRead.make({error, name: 'User services'})],
				time: DateTime.makeUnsafe(index * 15_000)
			}),
			{disks: [], point: Option.none()}
		)
	}
	const brief = Array.reduce(Array.range(0, 7), Array.empty<Observation>(), (previous, index) =>
		sample(previous, index, Option.none())
	)
	assert.isEmpty(changes(brief, [service.id]))
	assert.isEmpty(changes(sample(brief, 8, Option.some('unavailable')), [service.id]))
	const recovered = sample(brief, 8, Option.none())
	assert.isEmpty(changes(recovered, []))
	const events = changes(recovered, [service.id])
	if (!Array.isArrayNonEmpty(events)) return assert.fail('Missing recovery')
	assert.strictEqual(notification(events).aps.alert.title, 'Recovered')
	assert.isUndefined(notification(events).aps.sound)
})

function read(items: readonly InventoryItem[], userError: Option.Option<string>) {
	return Snapshot.make({
		items,
		sources: [
			SourceRead.make({error: userError, name: 'User services'}),
			SourceRead.make({error: Option.some('timed out'), name: 'System services'})
		],
		time: DateTime.makeUnsafe(0)
	})
}

it('silently closes an alert for a requested stop or an unloaded service, and keeps it while the read is unknown', () => {
	const stopped = {...service, failure: Option.none(), health: 'quiet' as const, state: 'inactive · dead'}
	const open = [service.id, ItemId.make('system:nginx.service'), 'resource:CPU']
	assert.deepStrictEqual(settled(read([stopped], Option.none()), open), [service.id])
	assert.deepStrictEqual(settled(read([], Option.none()), open), [service.id])
	assert.deepStrictEqual(settled(read([service], Option.none()), open), [])
	assert.deepStrictEqual(settled(read([{...stopped, running: true}], Option.none()), open), [])
	assert.deepStrictEqual(settled(read([stopped], Option.some('unavailable')), open), [])
	assert.deepStrictEqual(settled(Snapshot.make(Struct.assign(read([stopped], Option.none()), {sources: []})), open), [])
	// The closed alert rearms: the next sustained crash reaches the device again instead of joining the old incident.
	const crash = observations(
		[],
		Snapshot.make(Struct.assign(read([service], Option.none()), {time: DateTime.makeUnsafe(300_000)})),
		{disks: [], point: Option.none()}
	)
	assert.isEmpty(changes(crash, open))
	const rearmed = Array.difference(open, settled(read([stopped], Option.none()), open))
	assert.deepStrictEqual(Array.map(changes(crash, rearmed), Struct.get('key')), [service.id])
})
