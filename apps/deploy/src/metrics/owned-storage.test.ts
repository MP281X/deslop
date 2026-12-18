import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Option} from 'effect'

import {AppStorage} from './contract.ts'
import {
	DockerUsage,
	containerDisks,
	containerStorage,
	dockerBytes,
	duPaths,
	duTotals,
	measuredBy,
	servicePaths,
	storageDue,
	unitDirectories,
	usedOf
} from './owned-storage.ts'

import {AppId, InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import type {ServiceScope} from '#inventory/contract.ts'

const HOME = '/home/owner'

function service(name: string, options: {readonly owned?: boolean; readonly scope?: ServiceScope} = {}) {
	return InventoryItem.make({
		active: true,
		detail: '',
		id: ItemId.make(`${options.scope ?? 'user'}:${name}`),
		kind: 'service',
		name: UnitId.make(name),
		owned: Option.liftPredicate(true, () => options.owned === true),
		scope: Option.some(options.scope ?? 'user'),
		state: 'running',
		url: Option.none()
	})
}

const SHOW = Array.join(
	[
		'Id=game.service',
		'WorkingDirectory=/home/owner/game',
		'StateDirectory=game game-extra:alias',
		'CacheDirectory=',
		'LogsDirectory=',
		'ConfigurationDirectory=',
		'',
		'Id=agent.service',
		'WorkingDirectory=!/home/owner',
		'StateDirectory=',
		'',
		'Id=preview-stash-t3-1.service',
		'WorkingDirectory=/home/owner/.t3/worktrees/repo/t3-1',
		'StateDirectory='
	],
	'\n'
)

it('finds what a service owns from its name, or from the directories systemd gives it', () => {
	const units = unitDirectories(SHOW, 'user', HOME)
	assert.deepStrictEqual(servicePaths(service('t3code.service'), HOME, units), ['/home/owner/.t3'])
	assert.deepStrictEqual(servicePaths(service('deslop-stash.service', {owned: true}), HOME, units), [
		'/home/owner/.deslop/stash'
	])
	// An unowned unit with a Deslop name is no Deslop app.
	assert.deepStrictEqual(servicePaths(service('deslop-stash.service'), HOME, units), [])
	assert.deepStrictEqual(servicePaths(service('game.service'), HOME, units), [
		'/home/owner/.local/state/game',
		'/home/owner/.local/state/game-extra',
		'/home/owner/game'
	])
	// Running in the home owns nothing of it.
	assert.deepStrictEqual(servicePaths(service('agent.service'), HOME, units), [])
	assert.deepStrictEqual(servicePaths(service('preview-stash-t3-1.service'), HOME, units), [
		'/home/owner/.t3/worktrees/repo/t3-1/.deslop'
	])
	assert.deepStrictEqual(servicePaths(service('game.service', {scope: 'system'}), HOME, units), [])
	assert.deepStrictEqual(unitDirectories('Id=db.service\nStateDirectory=db\n', 'system', HOME), {
		'system:db.service': {directories: ['/var/lib/db'], working: Option.none()}
	})
})

it('reads a nested workload in the outer walk first, so each byte counts once', () => {
	const t3 = {id: AppId.make('service:user:t3code.service'), paths: ['/home/owner/.t3']}
	const preview = {
		id: AppId.make('service:user:preview-stash-t3-1.service'),
		paths: ['/home/owner/.t3/worktrees/repo/t3-1/.deslop']
	}
	const stash = {id: AppId.make('service:user:deslop-stash.service'), paths: ['/home/owner/.deslop/stash']}
	const targets = [t3, preview, stash]
	const paths = duPaths(t3, targets)
	assert.deepStrictEqual(paths, ['/home/owner/.t3/worktrees/repo/t3-1/.deslop', '/home/owner/.t3'])
	assert.deepStrictEqual(measuredBy(paths, targets), [t3, preview])
	// A sibling whose name only starts like the outer path stays out.
	assert.deepStrictEqual(duPaths({id: t3.id, paths: ['/home/owner/.t']}, targets), ['/home/owner/.t'])

	const totals = duTotals('4096\t/home/owner/.t3/worktrees/repo/t3-1/.deslop\u00001000000\t/home/owner/.t3\u0000')
	assert.deepStrictEqual(usedOf(t3.paths, totals), Option.some(1_000_000))
	assert.deepStrictEqual(usedOf(preview.paths, totals), Option.some(4096))
	assert.deepStrictEqual(usedOf(stash.paths, totals), Option.none())
})

it('repeats a reading no sooner than ten minutes, or two hundred times its cost, unless its subject changed', () => {
	const at = DateTime.makeUnsafe(0)
	const cheap = Option.some({at, cost: Duration.seconds(1), key: 'a'})
	const costly = Option.some({at, cost: Duration.seconds(15), key: 'a'})
	assert.isTrue(storageDue(Option.none(), 'a', at))
	assert.isFalse(storageDue(cheap, 'a', DateTime.makeUnsafe(Duration.toMillis(Duration.minutes(9)))))
	assert.isTrue(storageDue(cheap, 'a', DateTime.makeUnsafe(Duration.toMillis(Duration.minutes(10)))))
	assert.isTrue(storageDue(cheap, 'b', at))
	assert.isFalse(storageDue(costly, 'a', DateTime.makeUnsafe(Duration.toMillis(Duration.minutes(49)))))
	assert.isTrue(storageDue(costly, 'a', DateTime.makeUnsafe(Duration.toMillis(Duration.minutes(50)))))
})

it('reads Docker sizes in decimal units', () => {
	assert.deepStrictEqual(dockerBytes('435.2MB'), Option.some(435_200_000))
	assert.deepStrictEqual(dockerBytes('20.48kB'), Option.some(20_480))
	assert.deepStrictEqual(dockerBytes('0B'), Option.some(0))
	assert.deepStrictEqual(dockerBytes('N/A'), Option.none())
})

it.effect(
	'splits images, volumes and written bind mounts between the containers that use them',
	Effect.fnUntraced(function* () {
		const volume = '{"Type":"volume","Name":"data","Source":"/var/lib/docker/volumes/data/_data","RW":true}'
		const containers = yield* containerDisks(
			Array.join(
				[
					`aaaaaaaaaaaa0000\tsha256:image\t1000\t[${volume},{"Type":"bind","Source":"/srv/db","RW":true},{"Type":"bind","Source":"/home/owner/dump","RW":false}]`,
					`bbbbbbbbbbbb0000\tsha256:image\t500\t[${volume},{"Type":"bind","Source":"/","RW":true}]`
				],
				'\n'
			),
			HOME
		)
		assert.deepStrictEqual(containers[0]?.binds, ['/srv/db'])
		assert.deepStrictEqual(containers[1]?.binds, [])
		const usage = DockerUsage.make({
			Images: [{Containers: '2', ID: 'sha256:image', Size: '1MB'}],
			Volumes: [{Links: '2', Name: 'data', Size: '10MB'}]
		})
		assert.deepStrictEqual(containerStorage(containers, usage, {'/srv/db': 2000}), [
			AppStorage.make({id: AppId.make('container:aaaaaaaaaaaa'), used: 1000 + 500_000 + 5_000_000 + 2000}),
			AppStorage.make({id: AppId.make('container:bbbbbbbbbbbb'), used: 500 + 500_000 + 5_000_000})
		])
	})
)
