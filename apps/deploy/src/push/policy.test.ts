import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Predicate, Struct} from 'effect'

import {NoticeId, noticePayload} from '@deslop/runtime/server/notifications'

import {crashLoop, deployNotices, diskOutlook, keepUsage, ramSince} from './policy.ts'

import {ItemId} from '#inventory/contract.ts'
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

it('projects the disks full within a day only from at least an hour of growth', () => {
	const disks = [Disk.make({mount: '/', total: 1000e9, used: 920e9})]
	const grown = [{at: DateTime.subtract(NOW, {hours: 10}), used: 900e9}]
	// 2 GB an hour leaves 40 hours: not yet. 8 GB an hour leaves two and a half.
	assert.deepStrictEqual(diskOutlook(grown, disks, NOW), Option.none())
	assert.deepStrictEqual(
		Option.map(diskOutlook(grown, [Disk.make({mount: '/', total: 1000e9, used: 980e9})], NOW), found =>
			Duration.toHours(found.left)
		),
		Option.some(2.5)
	)
	assert.deepStrictEqual(
		diskOutlook([{at: DateTime.subtract(NOW, {minutes: 50}), used: 100e9}], disks, NOW),
		Option.none()
	)
	assert.deepStrictEqual(
		diskOutlook([{at: DateTime.subtract(NOW, {hours: 2}), used: 950e9}], disks, NOW),
		Option.none()
	)
	const kept = keepUsage(keepUsage([], {at: NOW, used: 1}), {at: DateTime.add(NOW, {minutes: 2}), used: 2})
	assert.deepStrictEqual(Array.map(kept, Struct.get('used')), [1])
})

it('words a crash loop as time-sensitive with Open in Scope and Mute, and its all-clear as a passive replacement', () => {
	const crash = {
		item: ItemId.make('user:deslop-trips.service'),
		name: 'trips',
		reason: Option.some('out of memory'),
		restarts: 4,
		source: Option.some('trips'),
		steady: false
	}
	const [loop] = deployNotices({crashes: [crash], disk: Option.none(), ram: Option.none(), ramShare: Option.some(81)})
	if (Predicate.isUndefined(loop)) return assert.fail('Expected a notice')
	assert.deepStrictEqual(noticePayload(loop), {
		aps: {
			alert: {
				body: 'Restarted 4 times in 10\u00a0min · last exit: out of memory. Machine RAM 81\u00a0%.',
				title: 'trips keeps crashing'
			},
			category: 'deslop.crash',
			'interruption-level': 'time-sensitive',
			sound: 'default',
			'thread-id': 'crashes'
		},
		id: NoticeId.make('crash:user:deslop-trips.service'),
		link: 'scope:///?source=trips&view=logs&range=1h',
		path: '/?app=user%3Adeslop-trips.service'
	})
	const [steady] = deployNotices({
		crashes: [{...crash, steady: true}],
		disk: Option.none(),
		ram: Option.none(),
		ramShare: Option.none()
	})
	assert.deepStrictEqual(
		[steady?.id, steady?.level, steady?.replaces, steady?.title],
		[loop.id, 'passive', true, 'trips is stable again']
	)
	const machine = deployNotices({
		crashes: [],
		disk: Option.some({grew: 18e9, left: Duration.hours(9), share: 92}),
		ram: Option.some({share: 93, total: 16e9}),
		ramShare: Option.some(93)
	})
	assert.deepStrictEqual(
		Array.map(machine, notice => [notice.id, notice.level, notice.title, notice.body]),
		[
			['machine:ram', 'active', 'RAM above 90\u00a0%', '93\u00a0% of 16.0\u00a0GB in use for 10\u00a0min.'],
			['machine:disk', 'active', 'Disk filling up', 'Full in about 9\u00a0h · 92\u00a0% used · grew 18.0\u00a0GB today']
		]
	)
})
