import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, Predicate} from 'effect'

import {NoticeId, noticePayload} from '@deslop/runtime/server/notifications'

import {crashLoop, deployNotices, diskOutlook, ramSince} from './policy.ts'

import {ItemId} from '#inventory/contract.ts'
import {OUT_OF_MEMORY} from '#inventory/shared.ts'
import {Disk} from '#metrics/contract.ts'

const NOW = DateTime.makeUnsafe('2026-12-18T17:40:00Z')

function minutesAgo(...minutes: readonly number[]) {
	return Array.map(minutes, ago => DateTime.subtract(NOW, {minutes: ago}))
}

it('calls three starts within ten minutes a crash loop, and steady once thirty minutes pass without a start', () => {
	assert.deepStrictEqual(crashLoop(minutesAgo(1, 5, 12), NOW), Option.none())
	assert.deepStrictEqual(crashLoop(minutesAgo(1, 4, 9), NOW), Option.some({restarts: 3, steady: false}))
	assert.deepStrictEqual(crashLoop(minutesAgo(2, 3, 5, 8), NOW), Option.some({restarts: 4, steady: false}))
	assert.deepStrictEqual(crashLoop(minutesAgo(29, 31, 33), NOW), Option.some({restarts: 3, steady: false}))
	assert.deepStrictEqual(crashLoop(minutesAgo(30, 31, 33), NOW), Option.some({restarts: 3, steady: true}))
	// A lone start after the loop went quiet for thirty minutes is not a loop; starts closer together carry it on.
	assert.deepStrictEqual(crashLoop(minutesAgo(5, 40, 42, 44), NOW), Option.some({restarts: 3, steady: true}))
	assert.deepStrictEqual(crashLoop(minutesAgo(5, 25, 40, 42, 44), NOW), Option.some({restarts: 3, steady: false}))
})

it('times RAM from the first reading above 90 % and ends the run at or below it', () => {
	const first = DateTime.subtract(NOW, {minutes: 12})
	const start = ramSince(Option.none(), Option.some({at: first, share: 91}))
	assert.deepStrictEqual(start, Option.some(first))
	assert.deepStrictEqual(ramSince(start, Option.some({at: NOW, share: 95})), Option.some(first))
	assert.deepStrictEqual(ramSince(start, Option.some({at: NOW, share: 90})), Option.none())
	assert.deepStrictEqual(ramSince(start, Option.none()), Option.none())
})

// What is said of a disk of 1000 GB, from its use at each hour of the last day, read since `from`.
function outlook(useAt: (hour: number) => number, from = 0) {
	const storage = {
		day: Array.map(Array.range(from * 4, 96), quarter => ({
			storageUsed: Option.some(useAt(quarter / 4) * 1e9),
			time: DateTime.subtract(NOW, {minutes: (96 - quarter) * 15})
		})),
		disks: [Disk.make({total: 1000e9, used: useAt(24) * 1e9})]
	}
	return Option.map(diskOutlook(storage, NOW), found => [Duration.toHours(found.left), found.grew / 1e9])
}

it('says when the disks fill only for growth that lasts', () => {
	assert.deepStrictEqual(
		[
			// Steady growth, with six hours left and with a hundred.
			outlook(hour => 400 + hour * 20),
			outlook(hour => 752 + hour * 2),
			// Made at noon and dropped an hour ago; grown until six hours ago and still since.
			outlook(hour => (hour > 12 && hour < 23 ? 900 : 500)),
			outlook(hour => Number.min(200 + hour * 40, 920)),
			// Read for two hours only: too little growth to tell, then more than what is left.
			outlook(hour => 500 + (hour - 22) * 40, 22),
			outlook(hour => 600 + (hour - 22) * 150, 22),
			// All but full, and no longer growing.
			outlook(hour => 1019 - hour)
		],
		[
			Option.some([6, 480]),
			Option.none(),
			Option.none(),
			Option.none(),
			Option.none(),
			Option.some([8, 300]),
			Option.some([12, 0])
		]
	)
})

it('words a crash loop as time-sensitive, and its all-clear as a passive replacement', () => {
	const crash = {
		item: ItemId.make('user:deslop-trips.service'),
		memory: Option.some(390e6),
		name: 'Trips',
		reason: Option.some(OUT_OF_MEMORY),
		restarts: 4,
		source: Option.some('trips'),
		steady: false
	}
	const [loop] = deployNotices({crashes: [crash], disk: Option.none(), ram: Option.none()})
	if (Predicate.isUndefined(loop)) return assert.fail('Expected a notice')
	assert.deepStrictEqual(noticePayload(loop), {
		aps: {
			alert: {body: '4 times this hour, killed at 390\u00a0MB', title: 'Trips keeps restarting'},
			'interruption-level': 'time-sensitive',
			sound: 'default',
			'thread-id': 'crashes'
		},
		id: NoticeId.make('crash:user:deslop-trips.service'),
		path: '/?tile=trips'
	})
	const [steady] = deployNotices({crashes: [{...crash, steady: true}], disk: Option.none(), ram: Option.none()})
	assert.deepStrictEqual(
		[steady?.id, steady?.level, steady?.replaces, steady?.title],
		[loop.id, 'passive', true, 'Trips is stable again']
	)
	const machine = deployNotices({
		crashes: [],
		disk: Option.some({grew: 18e9, left: Duration.hours(9), share: 92}),
		ram: Option.some({share: 93, total: 16e9})
	})
	assert.deepStrictEqual(
		Array.map(machine, notice => [notice.id, notice.level, notice.title, notice.body]),
		[
			['machine:ram', 'active', 'RAM above 90\u00a0%', '93\u00a0% of 16.0\u00a0GB in use for 10\u00a0min.'],
			['machine:disk', 'active', 'Disk filling up', 'Full in about 9h · 92\u00a0% used · grew 18.0\u00a0GB today']
		]
	)
})
