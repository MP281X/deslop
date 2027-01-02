import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, HashMap, Number, Option, Predicate, Redacted, String, Struct, pipe} from 'effect'

import {NoticeId, Registered, Step, noticePayload} from '@deslop/runtime/server/notifications'
import {ApnsToken} from '@deslop/runtime/shared/apns'

import {addressSinceOf, crashesOf, deployAlerts, deployNotices, diskOutlook, ramShortage} from './policy.ts'

import {assess} from '#health/trouble.ts'
import {ExposureName, HttpsExposure, InventoryItem, ItemId} from '#inventory/contract.ts'
import {CADDY_UNIT, OUT_OF_MEMORY, STOPPED_CLEAN} from '#inventory/shared.ts'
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
			deployNotices({crashes, disk: Option.none(), disksRead: true, now: NOW, ram: Option.none()}),
			Array.filter(notice => String.startsWith(notice.id, 'service:')),
			Array.map(notice => [notice.title, notice.replaces])
		)
	}
	const crashes = [end(31, OUT_OF_MEMORY), end(35, OUT_OF_MEMORY), end(39, OUT_OF_MEMORY)]
	assert.deepStrictEqual(noticed([1, 5, 9], [end(1, STOPPED_CLEAN), end(5, STOPPED_CLEAN), end(9, STOPPED_CLEAN)]), [])
	assert.deepStrictEqual(noticed([1, 15, 25], [end(1, OUT_OF_MEMORY), end(15, OUT_OF_MEMORY)]), [])
	assert.deepStrictEqual(noticed([1, 5], [end(1, OUT_OF_MEMORY), end(5, OUT_OF_MEMORY)]), [
		['Trips: Out of memory', false]
	])
	// A clean stop between two crashes hides no loop.
	assert.deepStrictEqual(noticed([1, 4, 7], [end(1, OUT_OF_MEMORY), end(4, STOPPED_CLEAN), end(7, OUT_OF_MEMORY)]), [
		['Trips: Out of memory', false]
	])
	// A loop is still told once the quiet after the last alert ends.
	const earlier = [end(15, OUT_OF_MEMORY), end(17, OUT_OF_MEMORY), end(19, OUT_OF_MEMORY)]
	assert.deepStrictEqual(noticed([15, 17, 19], earlier), [['Trips: Out of memory', false]])
	assert.deepStrictEqual(noticed([31, 35, 39], crashes), [['Trips is stable again', true]])
	assert.deepStrictEqual(noticed([31, 35, 39], [end(30, STOPPED_CLEAN), ...crashes]), [['Trips: Out of memory', false]])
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

it('words a crash loop with its cause as time-sensitive, and its all-clear as a passive replacement', () => {
	const crash = {
		app: 'trips',
		at: DateTime.subtract(NOW, {minutes: 1}),
		memory: Option.some(390e6),
		reason: Option.some(OUT_OF_MEMORY),
		restarts: 4,
		since: DateTime.subtract(NOW, {minutes: 5}),
		steady: false
	}
	const [loop] = deployNotices({crashes: [crash], disk: Option.none(), disksRead: true, now: NOW, ram: Option.none()})
	if (Predicate.isUndefined(loop)) return assert.fail('Expected a notice')
	assert.deepStrictEqual(noticePayload(loop), {
		aps: {
			alert: {body: '4 times this hour, killed at 390\u00A0MB', title: 'Trips: Out of memory'},
			'interruption-level': 'time-sensitive',
			sound: 'default',
			'thread-id': 'crashes'
		},
		id: NoticeId.make('service:trips'),
		path: '/?tile=trips'
	})
	const [steady] = deployNotices({
		crashes: [{...crash, steady: true}],
		disk: Option.none(),
		disksRead: true,
		now: NOW,
		ram: Option.none()
	})
	assert.deepStrictEqual(
		[steady?.id, steady?.level, steady?.replaces, steady?.title],
		[loop.id, 'passive', true, 'Trips is stable again']
	)
	const machine = deployNotices({
		crashes: [],
		disk: Option.some({grew: 18e9, left: Duration.hours(9), share: 92}),
		disksRead: true,
		now: NOW,
		ram: Option.some({share: 93, total: 16e9})
	})
	assert.deepStrictEqual(
		Array.map(machine, notice => [notice.id, notice.level, notice.title, notice.body]),
		[
			['machine:ram', 'active', 'RAM above 90\u00A0%', '93\u00A0% of 16.0\u00A0GB in use for 10\u00A0min.'],
			['machine:disk', 'active', 'Disk filling up', 'Full in about 9h · 92\u00A0% used · grew 18.0\u00A0GB today']
		]
	)
})

it('keeps a disk alert that stands until the disks are read after a start, and replaces it in place when room returns', () => {
	const disk = Option.some({grew: 18e9, left: Duration.hours(9), share: 92})
	const phone = Registered.make({
		receipts: [],
		session: Option.none(),
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat('a', 64)))
	})
	function owed(device: Registered, state: {disk: typeof disk; disksRead: boolean}) {
		const notices = deployNotices({...state, crashes: [], now: NOW, ram: Option.none()})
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
			Step.match({Send: s => [s.notice.id, s.notice.level, s.notice.title], Withdraw: () => ['withdraw']})
		),
		[['machine:disk', 'passive', 'Disk has room again']]
	)
})

it('alerts when an app or proxy stays down or unreachable, names the cause, and replaces that alert once it is back', () => {
	const tripsItem = InventoryItem.make({
		active: false,
		app: Option.some('trips'),
		failed: true,
		id: ItemId.make('user:deslop-trips.service'),
		kind: 'service',
		name: 'deslop-trips.service',
		running: false,
		state: 'failed'
	})
	const proxyItem = InventoryItem.make({
		active: false,
		id: ItemId.make(`user:${CADDY_UNIT}`),
		kind: 'service',
		name: CADDY_UNIT,
		running: false,
		state: 'inactive · dead'
	})
	const downRows = assess(
		{errors: [], exposures: [], host: 'worker', items: [tripsItem, proxyItem]},
		{
			now: NOW,
			releases: {trips: {at: DateTime.subtract(NOW, {hours: 2}), confirmed: true, version: '0.1.6503'}},
			starts: [],
			troubles: HashMap.make(
				[
					tripsItem.id,
					{reason: 'Exited with code 1', restarts: Option.none(), since: DateTime.subtract(NOW, {minutes: 4})}
				],
				[proxyItem.id, {reason: STOPPED_CLEAN, restarts: Option.none(), since: DateTime.subtract(NOW, {minutes: 3})}]
			)
		}
	)
	const down = deployAlerts({
		causes: {[tripsItem.id]: 'Can’t open its database'},
		crashes: [],
		disk: Option.none(),
		disksRead: true,
		now: NOW,
		ram: Option.none(),
		rows: downRows
	})
	assert.deepStrictEqual(
		Array.map(down.faults.apps, fault => [fault.app, fault.kind, fault.reason, Option.getOrUndefined(fault.version)]),
		[
			['trips', 'down', 'Can’t open its database', '0.1.6503'],
			['proxy', 'down', STOPPED_CLEAN, undefined]
		]
	)
	const phone = Registered.make({
		receipts: [],
		session: Option.none(),
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat('b', 64)))
	})
	const opened = Registered.plan(phone, down.notices, NOW, {cooldown: '30 minutes'}).steps
	assert.deepStrictEqual(
		Array.map(
			opened,
			Step.match({Send: s => [s.notice.id, s.notice.level, s.notice.title], Withdraw: () => ['withdraw']})
		),
		[
			['service:trips', 'time-sensitive', 'Trips is down: Can’t open its database'],
			['service:proxy', 'time-sensitive', 'Proxy is down']
		]
	)
	const upRows = assess(
		{
			errors: [],
			exposures: [],
			host: 'worker',
			items: [
				InventoryItem.make(Struct.assign(tripsItem, {active: true, failed: false, running: true, state: 'running'})),
				InventoryItem.make(Struct.assign(proxyItem, {active: true, running: true, state: 'running'}))
			]
		},
		{now: NOW, releases: {}, starts: [], troubles: HashMap.empty()}
	)
	const recovered = deployAlerts({
		causes: {},
		crashes: [],
		disk: Option.none(),
		disksRead: true,
		now: NOW,
		ram: Option.none(),
		rows: upRows
	})
	assert.deepStrictEqual(recovered.faults.apps, [])
	const alerted = Registered.make(Struct.assign(phone, {receipts: Array.map(opened, Struct.get('receipt'))}))
	const cleared = Registered.plan(alerted, recovered.notices, DateTime.add(NOW, {minutes: 2}), {
		cooldown: '30 minutes'
	}).steps
	assert.deepStrictEqual(
		Array.map(
			cleared,
			Step.match({Send: s => [s.notice.id, s.notice.level, s.notice.title], Withdraw: () => ['withdraw']})
		),
		[
			['service:trips', 'passive', 'Trips is back'],
			['service:proxy', 'passive', 'Proxy is back']
		]
	)
})

it('turns a shared Caddy exposure failure into one Proxy alert after the grace period, never one per app, and respects cooldown against flapping', () => {
	const apps = ['trips', 'stash', 'scope', 'gateway'] as const
	const items = [
		...Array.map(apps, app =>
			InventoryItem.make({
				active: true,
				app: Option.some(app),
				id: ItemId.make(`user:deslop-${app}.service`),
				kind: 'service',
				name: `deslop-${app}.service`,
				running: true,
				state: 'running'
			})
		),
		InventoryItem.make({
			active: true,
			id: ItemId.make(`user:${CADDY_UNIT}`),
			kind: 'service',
			name: CADDY_UNIT,
			running: true,
			state: 'running'
		})
	]
	const exposures = Array.map(apps, (app, i) =>
		HttpsExposure.make({
			failure: Option.some('Caddy did not load the owned public exposures'),
			id: ItemId.make(`exposure:${app}`),
			name: ExposureName.make(app),
			port: 5100 + i,
			url: `https://${app}.example.test`
		})
	)
	const rows = assess(
		{errors: [], exposures, host: 'worker', items},
		{now: NOW, releases: {}, starts: [], troubles: HashMap.empty()}
	)
	// Within the 1-minute grace period: zero active alerts.
	const firstSeen = addressSinceOf(rows, HashMap.empty(), NOW)
	const withinGrace = deployAlerts({
		addressSince: firstSeen,
		crashes: [],
		disk: Option.none(),
		disksRead: true,
		now: DateTime.add(NOW, {seconds: 30}),
		ram: Option.none(),
		rows
	})
	assert.deepStrictEqual(withinGrace.faults.apps, [])

	// After 1-minute grace: ONE Proxy alert (not 4 app alerts), with non-drifting `since = NOW`.
	const later = DateTime.add(NOW, {seconds: 90})
	const afterGrace = deployAlerts({
		addressSince: addressSinceOf(rows, firstSeen, later),
		crashes: [],
		disk: Option.none(),
		disksRead: true,
		now: later,
		ram: Option.none(),
		rows
	})
	assert.deepStrictEqual(
		Array.map(afterGrace.faults.apps, fault => [fault.app, fault.kind, fault.since]),
		[['proxy', 'address', NOW]]
	)
	const active = Array.filter(afterGrace.notices, notice => !notice.replaces)
	assert.deepStrictEqual(
		Array.map(active, notice => [notice.id, notice.title]),
		[['service:proxy', 'Proxy could not load exposures']]
	)

	// Flapping recovery + re-failure within Deploy's 30-minute cooldown does not buzz repeatedly.
	const phone = Registered.make({
		receipts: [],
		session: Option.none(),
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat('c', 64)))
	})
	const firstAlert = Registered.plan(phone, afterGrace.notices, later, {cooldown: '30 minutes'}).steps
	const afterOpen = Registered.make(Struct.assign(phone, {receipts: Array.map(firstAlert, Struct.get('receipt'))}))
	const healthyRows = assess(
		{errors: [], exposures: [], host: 'worker', items},
		{now: DateTime.add(later, {minutes: 1}), releases: {}, starts: [], troubles: HashMap.empty()}
	)
	const backTime = DateTime.add(later, {minutes: 1})
	const backStep = Registered.plan(
		afterOpen,
		deployNotices({
			crashes: [],
			disk: Option.none(),
			disksRead: true,
			now: backTime,
			ram: Option.none(),
			rows: healthyRows
		}),
		backTime,
		{cooldown: '30 minutes'}
	).steps
	const afterBack = Registered.make(Struct.assign(phone, {receipts: Array.map(backStep, Struct.get('receipt'))}))
	const flapTime = DateTime.add(backTime, {minutes: 2})
	assert.deepStrictEqual(Registered.plan(afterBack, afterGrace.notices, flapTime, {cooldown: '30 minutes'}).steps, [])
})
