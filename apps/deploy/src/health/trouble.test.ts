import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, HashMap, Option, String, Struct, pipe} from 'effect'

import {causeOf, standingCrashes, troublesOf} from './trouble.ts'
import type {Since} from './trouble.ts'

import {InventoryItem, ItemId} from '#inventory/contract.ts'
import type {AppStarts} from '#inventory/contract.ts'
import {STOPPED_CLEAN} from '#inventory/shared.ts'
import {crashesOf} from '#push/policy.ts'

const NOW = DateTime.makeUnsafe('2026-12-22T12:00:00Z')

function ago(minutes: number) {
	return DateTime.subtract(NOW, {minutes})
}

function service(name: string, state: string, started = ago(0.1)) {
	return InventoryItem.make({
		// Deploy runs the proxy without owning it as an app.
		app: pipe(
			name,
			String.replace('deslop-', ''),
			Option.liftPredicate(() => name !== 'deslop-deploy-caddy')
		),
		failed: state === 'activating · auto-restart',
		id: ItemId.make(`user:${name}.service`),
		kind: 'service',
		name: `${name}.service`,
		running: state === 'running' || String.startsWith(state, 'activating'),
		started: Option.some(started),
		state
	})
}

// Runs of Trips that ended so many minutes ago, each after running for so many.
function runs(reason: string, ...ended: readonly (readonly [ago: number, ran: number])[]) {
	const stops = Array.map(ended, run => ({
		at: ago(run[0]),
		memory: Option.none(),
		ran: Option.some(Duration.minutes(run[1])),
		reason
	}))
	return [
		{app: 'trips', at: Array.map(Array.reverse(ended), run => ago(run[0] - 0.05)), crashes: stops, stops}
	] satisfies AppStarts
}

function read(item: InventoryItem, starts: AppStarts, since: Since = HashMap.empty()) {
	const [troubles, known] = troublesOf([item], {loops: crashesOf(starts, NOW), now: NOW, since, starts})
	return {
		known,
		trouble: pipe(
			troubles,
			HashMap.get(item.id),
			Option.map(found => [
				pipe(found.since, DateTime.distance(NOW), Duration.toMinutes),
				found.reason,
				Option.getOrUndefined(found.restarts)
			])
		)
	}
}

it('times an app that keeps crashing from the end of its last run that lasted, and remembers it past the hour', () => {
	const looping = service('deslop-trips', 'activating · auto-restart')

	const first = read(looping, runs('Exited with code 1', [1, 0.1], [2, 0.1], [3, 0.1], [20, 90], [50, 90]))
	assert.deepStrictEqual(first.trouble, Option.some([20, 'Exited with code 1', undefined]))
	const later = read(looping, runs('Exited with code 1', [1, 0.1], [2, 0.1], [3, 0.1]), first.known)
	assert.deepStrictEqual(later.trouble, Option.some([20, 'Exited with code 1', undefined]))
	// A run that lasted since then makes it a new outage.
	const again = read(looping, runs('Exited with code 1', [1, 0.1], [5, 14]), first.known)
	assert.deepStrictEqual(again.trouble, Option.some([5, 'Exited with code 1', undefined]))
	// Once it works again nothing is remembered.
	assert.isTrue(HashMap.isEmpty(read(service('deslop-trips', 'running', ago(3)), [], later.known).known))
})

it('lets an update, a lone crash and three updates in a row pass, but not an app that stays stopped', () => {
	const stopped = service('deslop-trips', 'inactive · dead')
	const updated = read(stopped, runs(STOPPED_CLEAN, [0.2, 60]))
	assert.deepStrictEqual(updated.trouble, Option.none())
	const since = HashMap.map(updated.known, () => ago(4))
	assert.deepStrictEqual(read(stopped, [], since).trouble, Option.some([4, 'Stopped', undefined]))
	assert.deepStrictEqual(
		read(service('deslop-trips', 'activating · auto-restart'), runs('Timed out', [0.1, 60])).trouble,
		Option.none()
	)
	const updates = runs(STOPPED_CLEAN, [1, 3], [4, 3], [7, 30])
	assert.deepStrictEqual(read(service('deslop-trips', 'running'), updates).trouble, Option.none())
	// Anything that is not an app of ours may rest.
	assert.deepStrictEqual(read(service('backup', 'inactive · dead'), [], since).trouble, Option.none())
})

it('times a new outage from now on, not from the last hour’s crash, before and after the journal knows it', () => {
	const stopped = service('deslop-trips', 'inactive · dead')
	const recovered = runs('Exited with code 1', [50, 90])
	assert.deepStrictEqual(read(stopped, recovered).trouble, Option.none())
	const stoppedLater = Array.map(recovered, app => ({
		...app,
		stops: [...Array.flatMap(runs(STOPPED_CLEAN, [5, 44]), Struct.get('stops')), ...app.stops]
	}))
	assert.deepStrictEqual(read(stopped, stoppedLater).trouble, Option.some([5, 'Stopped', undefined]))
})

it('takes a stopped proxy for trouble, since no app is reached without it', () => {
	const proxy = service('deslop-deploy-caddy', 'inactive · dead')
	assert.deepStrictEqual(
		read(proxy, [], HashMap.make([proxy.id, ago(4)])).trouble,
		Option.some([4, 'Stopped', undefined])
	)
})

it('gives a crash its minute of grace though the journal only knows the update before it', () => {
	const crashed = service('deslop-trips', 'activating · auto-restart')
	const first = read(crashed, runs(STOPPED_CLEAN, [40, 90]))
	assert.deepStrictEqual(first.trouble, Option.none())
	assert.deepStrictEqual(read(crashed, runs('Exited with code 1', [0.1, 39]), first.known).trouble, Option.none())
})

it('keeps a proxy that keeps restarting in trouble while it is briefly up, but not after one update', () => {
	const up = service('deslop-deploy-caddy', 'running')
	assert.deepStrictEqual(
		read(up, [], HashMap.make([up.id, ago(4)])).trouble,
		Option.some([4, 'Keeps restarting', undefined])
	)
	assert.deepStrictEqual(read(up, [], HashMap.make([up.id, ago(0.2)])).trouble, Option.none())
	const back = service('deslop-deploy-caddy', 'running', ago(3))
	assert.isTrue(HashMap.isEmpty(read(back, [], HashMap.make([up.id, ago(4)])).known))
})

it('takes one crash among updates for no loop', () => {
	const updates = [...runs(STOPPED_CLEAN, [1, 3], [4, 3], [7, 40]), ...runs('Exited with code 1', [50, 10])]
	const joined = pipe(
		updates,
		Array.take(1),
		Array.map(app => ({...app, stops: Array.flatMap(updates, Struct.get('stops'))}))
	)
	assert.deepStrictEqual(read(service('deslop-trips', 'running'), joined).trouble, Option.none())
})

it('counts the restarts of an app that comes back for a while each time', () => {
	const up = service('deslop-trips', 'running', ago(4))
	assert.deepStrictEqual(
		read(up, runs('Killed, out of memory', [4, 3], [8, 3], [12, 3])).trouble,
		Option.some([4, 'Killed, out of memory', 3])
	)
})

function crashesTold(release: Option.Option<DateTime.Utc>) {
	return Option.map(
		standingCrashes('trips', {now: NOW, release, starts: runs('Exited with code 1', [90, 10], [120, 30])}),
		found => [found.tile.figure, found.newest.at]
	)
}

it('holds an app’s crashes against it until its next release, however long it has run since', () => {
	assert.deepStrictEqual(crashesTold(Option.none()), Option.some(['2', ago(90)]))
	assert.deepStrictEqual(crashesTold(Option.some(ago(150))), Option.some(['2', ago(90)]))
	assert.deepStrictEqual(crashesTold(Option.some(ago(100))), Option.some(['1', ago(90)]))
	assert.deepStrictEqual(crashesTold(Option.some(ago(60))), Option.none())
})

it('says a known cause in plain words, the newest first, and never the words of the log', () => {
	assert.deepStrictEqual(
		causeOf(
			'Error: listen EADDRINUSE: 127.0.0.1\nMigrationError: failed\n  [cause]: SqliteError: unable to open database file\n    at x'
		),
		Option.some('Can’t open its database')
	)
	assert.deepStrictEqual(causeOf('Error: secret-token rejected'), Option.none())
})
