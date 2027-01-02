import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Number, Option, Predicate, Redacted, String, Struct, pipe} from 'effect'

import {NoticeId, Registered, Step, noticePayload} from '@deslop/runtime/server/notifications'
import {ApnsToken} from '@deslop/runtime/shared/apns'

import {crashesOf, deployAlerts, diskOutlook, ramShortage} from './policy.ts'

import {OUT_OF_MEMORY, STOPPED_CLEAN} from '#inventory/shared.ts'
import {MachineSample} from '#metrics/contract.ts'

const NOW = DateTime.makeUnsafe('2026-12-18T17:40:00Z')

// The machine as one stored point of its history.
function point(at: DateTime.Utc, used: {readonly memoryUsed?: number; readonly storageUsed?: number}) {
	return MachineSample.make({
		cpu: Option.none(),
		measured: Duration.seconds(1),
		memoryTotal: 16e9,
		memoryUsed: used.memoryUsed ?? 0,
		since: at,
		step: Duration.minutes(1),
		storageUsed: Option.fromUndefinedOr(used.storageUsed),
		time: at
	})
}

// The share said of RAM that used these shares of itself, one each minute, the newest now.
function shortage(...shares: readonly number[]) {
	const minutes = Array.map(Array.reverse(shares), (share, ago) =>
		point(DateTime.subtract(NOW, {minutes: ago}), {memoryUsed: share * 16e7})
	)
	return Option.map(ramShortage(Array.reverse(minutes), NOW), Struct.get('share'))
}

it('says RAM is short once ten of the last twelve minutes were above 90 %, whatever a clock set back left ahead', () => {
	assert.deepStrictEqual(shortage(40, 50, ...Array.replicate(91, 9), 95), Option.some(95))
	assert.deepStrictEqual(shortage(...Array.replicate(91, 9)), Option.none())
	assert.deepStrictEqual(shortage(...Array.replicate(91, 5), 60, 60, ...Array.replicate(91, 5)), Option.some(91))
	assert.deepStrictEqual(shortage(...Array.replicate(91, 9), 90, 90, 90), Option.none())
	const ahead = point(DateTime.add(NOW, {hours: 2}), {memoryUsed: 8e9})
	const full = Array.makeBy(10, ago => point(DateTime.subtract(NOW, {minutes: 9 - ago}), {memoryUsed: 15e9}))
	assert.isTrue(Option.isSome(ramShortage([...full, ahead], NOW)))
})

// A run that ended so many minutes ago.
function end(minutes: number, reason: string) {
	return {at: DateTime.subtract(NOW, {minutes}), memory: Option.none(), ran: Option.none(), reason}
}

it('opens no alert for clean restarts, and calls no app that is down stable', () => {
	function noticed(ago: readonly number[], stops: readonly ReturnType<typeof end>[]) {
		const crashes = crashesOf(
			[{app: 'trips', at: Array.map(ago, minutes => DateTime.subtract(NOW, {minutes})), crashes: [], stops}],
			NOW
		)
		return pipe(
			deployAlerts({crashes, disk: Option.none(), disksRead: true, ram: Option.none()}).notices,
			Array.filter(notice => String.startsWith(notice.id, 'crash:')),
			Array.map(notice => [notice.title, notice.replaces])
		)
	}
	const crashes = [end(31, OUT_OF_MEMORY), end(35, OUT_OF_MEMORY), end(39, OUT_OF_MEMORY)]
	assert.deepStrictEqual(noticed([1, 5, 9], [end(1, STOPPED_CLEAN), end(5, STOPPED_CLEAN), end(9, STOPPED_CLEAN)]), [])
	assert.deepStrictEqual(noticed([1, 15, 25], [end(1, OUT_OF_MEMORY), end(15, OUT_OF_MEMORY)]), [])
	assert.deepStrictEqual(noticed([1, 5], [end(1, OUT_OF_MEMORY), end(5, OUT_OF_MEMORY)]), [
		['Trips keeps restarting', false]
	])
	// A clean stop between two crashes hides no loop.
	assert.deepStrictEqual(noticed([1, 4, 7], [end(1, OUT_OF_MEMORY), end(4, STOPPED_CLEAN), end(7, OUT_OF_MEMORY)]), [
		['Trips keeps restarting', false]
	])
	// A loop is still told once the quiet after the last alert ends.
	const earlier = [end(15, OUT_OF_MEMORY), end(17, OUT_OF_MEMORY), end(19, OUT_OF_MEMORY)]
	assert.deepStrictEqual(noticed([15, 17, 19], earlier), [['Trips keeps restarting', false]])
	assert.deepStrictEqual(noticed([31, 35, 39], crashes), [['Trips is stable again', true]])
	assert.deepStrictEqual(noticed([31, 35, 39], [end(30, STOPPED_CLEAN), ...crashes]), [
		['Trips keeps restarting', false]
	])
})

// What is said of a disk of 1000 GB, from its use at each hour of the last day, read since `from`.
function outlook(useAt: (hour: number) => number, from = 0) {
	const storage = {
		day: Array.map(Array.range(from * 4, 96), quarter =>
			point(DateTime.subtract(NOW, {minutes: (96 - quarter) * 15}), {storageUsed: useAt(quarter / 4) * 1e9})
		),
		disks: [{total: 1000e9, used: useAt(24) * 1e9}]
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
		app: 'trips',
		memory: Option.some(390e6),
		reason: Option.some(OUT_OF_MEMORY),
		restarts: 4,
		since: DateTime.subtract(NOW, {minutes: 5}),
		steady: false
	}
	const [loop] = deployAlerts({crashes: [crash], disk: Option.none(), disksRead: true, ram: Option.none()}).notices
	if (Predicate.isUndefined(loop)) return assert.fail('Expected a notice')
	assert.deepStrictEqual(noticePayload(loop), {
		aps: {
			alert: {body: '4 times this hour, killed at 390\u00A0MB', title: 'Trips keeps restarting'},
			'interruption-level': 'time-sensitive',
			sound: 'default',
			'thread-id': 'crashes'
		},
		id: NoticeId.make('crash:trips'),
		path: '/?tile=trips'
	})
	const [steady] = deployAlerts({
		crashes: [{...crash, steady: true}],
		disk: Option.none(),
		disksRead: true,
		ram: Option.none()
	}).notices
	assert.deepStrictEqual(
		[steady?.id, steady?.level, steady?.replaces, steady?.title],
		[loop.id, 'passive', true, 'Trips is stable again']
	)
	const machine = deployAlerts({
		crashes: [],
		disk: Option.some({grew: 18e9, left: Duration.hours(9), share: 92}),
		disksRead: true,
		ram: Option.some({share: 93, total: 16e9})
	}).notices
	assert.deepStrictEqual(
		Array.map(machine, notice => [notice.id, notice.level, notice.title, notice.body]),
		[
			['machine:ram', 'active', 'RAM above 90\u00A0%', '93\u00A0% of 16.0\u00A0GB in use for 10\u00A0min.'],
			['machine:disk', 'active', 'Disk filling up', 'Full in about 9h · 92\u00A0% used · grew 18.0\u00A0GB today']
		]
	)
})

it('keeps a disk alert that stands until the disks are read after a start, then withdraws it once room returns', () => {
	const disk = Option.some({grew: 18e9, left: Duration.hours(9), share: 92})
	const phone = Registered.make({
		receipts: [],
		session: Option.none(),
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat('a', 64)))
	})
	function owed(device: Registered, state: {disk: typeof disk; disksRead: boolean}) {
		const notices = deployAlerts({...state, crashes: [], ram: Option.none()}).notices
		return Registered.plan(device, notices, NOW, {cooldown: '30 minutes'}).steps
	}
	const [sent] = owed(phone, {disk, disksRead: true})
	if (Predicate.isUndefined(sent)) return assert.fail('Expected an alert')
	const alerted = Registered.make(Struct.assign(phone, {receipts: [sent.receipt]}))
	assert.deepStrictEqual(owed(phone, {disk: Option.none(), disksRead: false}), [])
	assert.deepStrictEqual(owed(alerted, {disk: Option.none(), disksRead: false}), [])
	assert.deepStrictEqual(
		Array.map(
			owed(alerted, {disk: Option.none(), disksRead: true}),
			Step.match({Send: s => [s.notice.id, s.notice.title], Withdraw: () => ['withdraw']})
		),
		[['withdraw']]
	)
})

it('shares active crash faults and clears them once the app is steady', () => {
	const since = DateTime.subtract(NOW, {minutes: 5})
	const crash = {
		app: 'trips',
		memory: Option.some(390e6),
		reason: Option.some(OUT_OF_MEMORY),
		restarts: 4,
		since,
		steady: false
	}
	const active = deployAlerts({crashes: [crash], disk: Option.none(), disksRead: true, ram: Option.none()})
	assert.deepStrictEqual(
		Array.map(active.faults.apps, fault => [fault.app, fault.since]),
		[['trips', since]]
	)
	const steady = deployAlerts({
		crashes: [{...crash, steady: true}],
		disk: Option.none(),
		disksRead: true,
		ram: Option.none()
	})
	assert.deepStrictEqual(steady.faults.apps, [])
})
