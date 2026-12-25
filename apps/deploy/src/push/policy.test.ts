import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Number, Option, Predicate, pipe} from 'effect'

import {NoticeId, noticePayload} from '@deslop/runtime/server/notifications'

import {crashLoop, deployNotices, diskOutlook, ramSince} from './policy.ts'

import {ItemId} from '#inventory/contract.ts'
import {OUT_OF_MEMORY} from '#inventory/shared.ts'
import {Disk, HistoryRead, Sample} from '#metrics/contract.ts'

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

// The hours until a disk of 1000 GB is full, from its use at each hour of the last day; below zero is an hour nobody read.
function hoursLeft(useAt: (hour: number) => number) {
	const history = HistoryRead.make({
		disks: [Disk.make({total: 1000e9, used: useAt(24) * 1e9})],
		error: Option.none(),
		latestCpu: Option.none(),
		load: [],
		slots: Array.makeBy(60, slot =>
			pipe(
				useAt((slot * 24) / 59),
				Option.liftPredicate(Number.isGreaterThanOrEqualTo(0)),
				Option.map(used =>
					Sample.make({
						apps: Option.none(),
						cpu: Option.none(),
						measured: Duration.minutes(24),
						memoryTotal: 1,
						memoryUsed: 1,
						since: NOW,
						step: Duration.minutes(15),
						storageUsed: Option.some(used * 1e9),
						time: NOW
					})
				)
			)
		),
		stale: false,
		time: NOW
	})
	return Option.map(diskOutlook(history), found => pipe(found.left, Duration.toHours, Number.round(0)))
}

it('says when the disks fill only for growth that lasts', () => {
	assert.deepStrictEqual(
		[
			// Steady growth, with six hours left and with a hundred.
			hoursLeft(hour => 400 + hour * 20),
			hoursLeft(hour => 750 + hour * 2),
			// Made at noon and dropped an hour ago; grown until ten and still since.
			hoursLeft(hour => (hour > 12 && hour < 23 ? 900 : 500)),
			hoursLeft(hour => Number.min(400 + hour * 40, 800)),
			// Read for two hours only: too little growth to tell, then more than what is left.
			hoursLeft(hour => (hour < 22 ? -1 : 500 + (hour - 22) * 40)),
			hoursLeft(hour => (hour < 22 ? -1 : 500 + (hour - 22) * 160)),
			// Full, so it grows no more.
			hoursLeft(Function.constant(1000))
		],
		[Option.some(6), Option.none(), Option.none(), Option.none(), Option.none(), Option.some(17), Option.some(0)]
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
