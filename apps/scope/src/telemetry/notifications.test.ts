import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Record, Redacted, Schema, String, Struct} from 'effect'

import {NoticeId, Registered, Step, collapseOf, noticePayload} from '@deslop/runtime/server/notifications'
import type {Receipt} from '@deslop/runtime/server/notifications'
import {ApnsToken} from '@deslop/runtime/shared/apns'
import {ActiveFaults, ActiveServiceFault} from '@deslop/runtime/shared/faults'

import {ReleaseVersion, ServiceName} from './contract.ts'
import {Incident, StepFailures, incidentsOf} from './incidents.ts'
import {scopeNotices} from './notifications.ts'

const BASE = DateTime.makeUnsafe('2026-12-28T16:21:54Z')

function at(seconds: number) {
	return DateTime.add(BASE, {seconds})
}

function makeIncident(
	overrides: Omit<Partial<Incident>, 'service'> & {readonly name: string; readonly service: string}
) {
	const service = ServiceName.make(overrides.service)
	const failingSpan = overrides.failingSpan ?? overrides.name
	return Incident.make({
		chainEnd: at(250),
		chainStart: at(0),
		clean: 0,
		error: Option.none(),
		failedAt: at(250),
		failingSpan,
		failures: 5,
		firstSpan: overrides.firstSpan ?? failingSpan,
		needed: 3,
		open: true,
		runtime: 'server',
		sender: service,
		side: 'server',
		state: 'failing',
		trace: Option.none(),
		updated: false,
		version: Option.some(ReleaseVersion.make('0.1.6128')),
		...overrides,
		service
	})
}

function makePhone(receipts: readonly Receipt[] = []) {
	return Registered.make({
		receipts,
		session: Option.none(),
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat('a', 64)))
	})
}

function applyPlan(device: Registered, notices: ReturnType<typeof scopeNotices>, now: DateTime.Utc) {
	const plan = Registered.plan(device, notices, now, {cooldown: '30 minutes'})
	const next = Record.values({
		...Record.fromIterableBy(device.receipts, Struct.get('id')),
		...Record.fromIterableWith(plan.steps, step => [step.receipt.id, step.receipt])
	})
	return {
		events: Array.map(
			plan.steps,
			Step.match({
				Send: sent => `${sent.notice.level} ${sent.notice.id} :: ${sent.notice.title} | ${sent.notice.body}`,
				Withdraw: w => `withdraw ${w.receipt.id}`
			})
		),
		phone: makePhone(next)
	}
}

it('replays 28 Dec sign-in outage (104 failures, 5 routes, 3 apps) as one alert that updates in place on recovery', () => {
	const identify = {
		error: Option.some('Missing key\n  at ["kind"]'),
		failingSpan: 'POST /api/identify',
		version: Option.some(ReleaseVersion.make('0.1.6128'))
	}
	const tripsMcp = makeIncident({
		...identify,
		chainEnd: at(250),
		chainStart: at(0),
		failedAt: at(250),
		failures: 34,
		name: 'POST /mcp',
		service: '@deslop/trips-server'
	})
	const deployMcp = makeIncident({
		...identify,
		chainEnd: at(250),
		chainStart: at(44),
		failedAt: at(250),
		failures: 27,
		name: 'POST /mcp',
		service: '@deslop/deploy-server'
	})
	const stashMcp = makeIncident({
		...identify,
		chainEnd: at(250),
		chainStart: at(62),
		failedAt: at(250),
		failures: 33,
		name: 'POST /mcp',
		service: '@deslop/stash-server'
	})
	const stashWeb = makeIncident({
		...identify,
		chainEnd: at(241),
		chainStart: at(197),
		failedAt: at(241),
		failures: 5,
		name: 'GET /*',
		service: '@deslop/stash-server'
	})
	const tripsWeb = makeIncident({
		...identify,
		chainEnd: at(241),
		chainStart: at(197),
		failedAt: at(241),
		failures: 5,
		name: 'GET /*',
		service: '@deslop/trips-server'
	})

	// Minute 1: Trips is first to trigger.
	const step1 = applyPlan(makePhone(), scopeNotices([tripsMcp], at(52)), at(52))
	assert.strictEqual(step1.events.length, 1)
	assert.isTrue(
		String.startsWith(step1.events[0] ?? '', 'active fault:shared:sign-in :: Trips: Data in an unexpected shape')
	)

	// Minute 2: Deploy joins — replaces the same notification passively without opening a second alert.
	const step2 = applyPlan(step1.phone, scopeNotices([tripsMcp, deployMcp], at(80)), at(80))
	assert.strictEqual(step2.events.length, 1)
	assert.isTrue(
		String.startsWith(
			step2.events[0] ?? '',
			'passive fault:shared:sign-in :: Sign-in checks: Data in an unexpected shape'
		)
	)

	// Minute 3-4: Stash and both GET /* routes join (104 failures across 5 routes) — same single alert, no extra push.
	const all5 = [tripsMcp, deployMcp, stashMcp, stashWeb, tripsWeb]
	const allNotices = scopeNotices(all5, at(260))
	assert.isTrue(String.includes(allNotices[0]?.body ?? '', '104 runs across 5 routes'))
	const step3 = applyPlan(step2.phone, allNotices, at(260))
	assert.deepStrictEqual(step3.events, [])
	assert.strictEqual(step3.phone.receipts.length, 1)

	// Partial quiet (GET /* quiet, POST /mcp still within 10 min) — alert stays active.
	const partial = [
		tripsMcp,
		deployMcp,
		stashMcp,
		Incident.make(Struct.assign(stashWeb, {open: false, state: 'unproven' as const})),
		Incident.make(Struct.assign(tripsWeb, {open: false, state: 'unproven' as const}))
	]
	const step4 = applyPlan(step3.phone, scopeNotices(partial, at(845)), at(845))
	assert.deepStrictEqual(step4.events, [])

	// Recovery: all five routes passed and quiet for 10 min — the exact same alert changes in place.
	const passed = Array.map(all5, inc => Incident.make(Struct.assign(inc, {open: false, state: 'unproven' as const})))
	const step5 = applyPlan(step4.phone, scopeNotices(passed, at(860)), at(860))
	assert.deepStrictEqual(step5.events, [
		'passive fault:shared:sign-in :: Sign-in checks works again | Deploy, Stash, Trips · passed since it last failed'
	])
	assert.strictEqual(step5.phone.receipts.length, 1)
})

it('replays 31 Dec Trips APNs outage (198 failures) as one alert and its recovery in place', () => {
	const dec31 = DateTime.makeUnsafe('2026-12-31T13:32:14Z')
	const apns = makeIncident({
		chainEnd: DateTime.makeUnsafe('2026-12-31T15:10:35Z'),
		chainStart: dec31,
		error: Option.some('APNs created no channel: 403'),
		failedAt: DateTime.makeUnsafe('2026-12-31T15:10:35Z'),
		failingSpan: 'Apns.createChannel',
		failures: 198,
		name: 'Push.round',
		service: '@deslop/trips-server',
		version: Option.some(ReleaseVersion.make('0.1.6503'))
	})
	const opened = applyPlan(
		makePhone(),
		scopeNotices([apns], DateTime.makeUnsafe('2026-12-31T15:11:00Z')),
		DateTime.makeUnsafe('2026-12-31T15:11:00Z')
	)
	assert.strictEqual(opened.events.length, 1)
	assert.isTrue(
		String.startsWith(
			opened.events[0] ?? '',
			'active fault:app:trips:Apns.createChannel :: Trips: APNs created no channel'
		)
	)

	const recovered = applyPlan(
		opened.phone,
		scopeNotices(
			[Incident.make(Struct.assign(apns, {clean: 3, open: false, state: 'solved' as const, updated: true}))],
			DateTime.makeUnsafe('2026-12-31T20:00:00Z')
		),
		DateTime.makeUnsafe('2026-12-31T20:00:00Z')
	)
	assert.deepStrictEqual(recovered.events, [
		'passive fault:app:trips:Apns.createChannel :: Trips recovered | Push.round · enough clean runs since'
	])
	assert.strictEqual(recovered.phone.receipts.length, 1)
})

it('keeps alert ids stable when a failing span or error cause shifts mid-outage, and recovers cleanly', () => {
	// Single route shifting from Media.command to Media.inspect in one chain keeps its firstSpan id.
	const first = makeIncident({
		error: Option.some('Command failed'),
		failingSpan: 'Media.command',
		firstSpan: 'Media.command',
		name: 'Notes.organize',
		service: '@deslop/stash-server'
	})
	const shifted = Incident.make(Struct.assign(first, {failingSpan: 'Media.inspect'}))
	const p2 = applyPlan(
		applyPlan(makePhone(), scopeNotices([first], at(60)), at(60)).phone,
		scopeNotices([shifted], at(120)),
		at(120)
	)
	assert.deepStrictEqual(p2.events, [])
	const p3 = applyPlan(
		p2.phone,
		scopeNotices(
			[Incident.make(Struct.assign(shifted, {open: false, state: 'unproven' as const, updated: true}))],
			at(900)
		),
		at(900)
	)
	assert.deepStrictEqual(p3.events, [
		'passive fault:app:stash:Media.command :: Stash may be fixed | Notes.organize · a newer release runs'
	])

	// Sign-in failures changing error cause (shape -> DNS -> HTTP 500) update the same alert passively with zero withdrawals.
	const e1 = makeIncident({
		error: Option.some('Missing key'),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		service: '@deslop/trips-server'
	})
	const s1 = applyPlan(makePhone(), scopeNotices([e1], at(60)), at(60))
	const s2 = applyPlan(
		s1.phone,
		scopeNotices([Incident.make(Struct.assign(e1, {error: Option.some('ENOTFOUND')}))], at(120)),
		at(120)
	)
	const s3 = applyPlan(
		s2.phone,
		scopeNotices([Incident.make(Struct.assign(e1, {error: Option.some('HTTP 500')}))], at(180)),
		at(180)
	)
	assert.isTrue(String.startsWith(s1.events[0] ?? '', 'active fault:shared:sign-in'))
	assert.isTrue(String.startsWith(s2.events[0] ?? '', 'passive fault:shared:sign-in'))
	assert.isTrue(String.startsWith(s3.events[0] ?? '', 'passive fault:shared:sign-in'))
	assert.strictEqual(s3.phone.receipts.length, 1)
})

it('does not let a rarely-used quiet route from yesterday hide a brand-new sign-in outage today', () => {
	const yesterdayTrips = makeIncident({
		chainEnd: at(250),
		chainStart: at(0),
		error: Option.some('Missing key'),
		failedAt: at(250),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		open: false,
		service: '@deslop/trips-server',
		state: 'solved'
	})
	const yesterdayRare = makeIncident({
		chainEnd: at(240),
		chainStart: at(10),
		error: Option.some('Missing key'),
		failedAt: at(240),
		failingSpan: 'POST /api/identify',
		name: 'GET /rare',
		open: false,
		service: '@deslop/deploy-server',
		state: 'failing'
	})
	// Yesterday opened, then trips passed and everything went quiet -> shared sign-in recovers so receipt closes.
	const recovered = applyPlan(
		applyPlan(
			makePhone(),
			scopeNotices(
				[
					Incident.make(Struct.assign(yesterdayTrips, {open: true, state: 'failing' as const})),
					Incident.make(Struct.assign(yesterdayRare, {open: true, state: 'failing' as const}))
				],
				at(260)
			),
			at(260)
		).phone,
		scopeNotices([yesterdayTrips, yesterdayRare], at(900)),
		at(900)
	)
	assert.isTrue(String.startsWith(recovered.events[0] ?? '', 'passive fault:shared:sign-in :: Sign-in checks'))

	// Next day: new sign-in outage fires a fresh active alert.
	const nextDay = DateTime.add(BASE, {hours: 24})
	const todayTrips = makeIncident({
		chainEnd: DateTime.add(nextDay, {seconds: 90}),
		chainStart: nextDay,
		error: Option.some('Missing key'),
		failedAt: DateTime.add(nextDay, {seconds: 90}),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		open: true,
		service: '@deslop/trips-server',
		state: 'failing'
	})
	const fresh = applyPlan(
		recovered.phone,
		scopeNotices([yesterdayTrips, yesterdayRare, todayTrips], DateTime.add(nextDay, {seconds: 100})),
		DateTime.add(nextDay, {seconds: 100})
	)
	assert.isTrue(
		String.startsWith(fresh.events[0] ?? '', 'active fault:shared:sign-in :: Trips: Data in an unexpected shape')
	)
})

it('keeps two unrelated faults at once as two separate alerts, even on the same app or generic route name', () => {
	const tripsApns = makeIncident({
		error: Option.some('APNs created no channel: 403'),
		failingSpan: 'Apns.createChannel',
		name: 'Push.round',
		service: '@deslop/trips-server'
	})
	const tripsDb = makeIncident({
		error: Option.some('SQLITE_BUSY: database is locked'),
		failingSpan: 'Flights.save',
		name: 'flights.save',
		service: '@deslop/trips-server'
	})
	const stashFetch = makeIncident({
		error: Option.some('TimeoutException: timed out'),
		failingSpan: 'Sources.fetch',
		name: 'Notes.organize',
		service: '@deslop/stash-server'
	})
	const tripsRoot = makeIncident({
		error: Option.some('SQLITE_CANTOPEN'),
		failingSpan: 'GET /*',
		name: 'GET /*',
		service: '@deslop/trips-server'
	})
	const stashRoot = makeIncident({
		error: Option.some('SQLITE_CANTOPEN'),
		failingSpan: 'GET /*',
		name: 'GET /*',
		service: '@deslop/stash-server'
	})

	assert.strictEqual(scopeNotices([tripsApns, stashFetch], at(300)).length, 2)
	assert.strictEqual(scopeNotices([tripsApns, tripsDb], at(300)).length, 2)
	assert.strictEqual(scopeNotices([tripsRoot, stashRoot], at(300)).length, 2)
})

it('suppresses only matching Deploy symptoms without swallowing unrelated same-app faults or firing late after recovery', () => {
	const tripsConnRefused = makeIncident({
		chainEnd: at(300),
		chainStart: at(240),
		error: Option.some('ECONNREFUSED'),
		failedAt: at(300),
		failingSpan: 'GET /rides',
		name: 'GET /rides',
		service: '@deslop/trips-server',
		version: Option.some(ReleaseVersion.make('0.1.6503'))
	})
	const tripsApns403 = makeIncident({
		chainEnd: at(300),
		chainStart: at(100),
		error: Option.some('APNs created no channel: 403'),
		failedAt: at(300),
		failingSpan: 'Apns.createChannel',
		name: 'Push.round',
		service: '@deslop/trips-server',
		version: Option.some(ReleaseVersion.make('0.1.6503'))
	})
	const stashUnrelated = makeIncident({
		chainEnd: at(300),
		chainStart: at(240),
		error: Option.some('TimeoutException: timed out'),
		failedAt: at(300),
		failingSpan: 'Sources.fetch',
		name: 'Notes.organize',
		service: '@deslop/stash-server',
		version: Option.some(ReleaseVersion.make('0.1.6503'))
	})
	const deploy = ActiveFaults.make({
		apps: [
			ActiveServiceFault.make({
				app: 'trips',
				at: at(300),
				kind: 'crash',
				reason: 'Out of memory',
				since: at(240),
				version: Option.some('0.1.6503')
			})
		],
		disk: false,
		ram: false
	})

	// Deploy covers tripsConnRefused (outage symptom on trips), NOT tripsApns403 (unrelated 403 even 2m earlier) or stashUnrelated.
	assert.deepStrictEqual(
		Array.map(
			scopeNotices([tripsConnRefused, tripsApns403, stashUnrelated], at(300), Option.some(deploy)),
			Struct.get('id')
		),
		[
			NoticeId.make('fault:app:trips:Apns.createChannel'),
			NoticeId.make('fault:app:stash:Sources.fetch'),
			NoticeId.make('fault:app:deploy:unreachable')
		]
	)

	// When Deploy is down (Option.none()), Scope suppresses nothing and alerts on all three.
	assert.strictEqual(scopeNotices([tripsConnRefused, tripsApns403, stashUnrelated], at(300), Option.none()).length, 3)

	// Gateway down t+0..t+3m, cleared at t+4m: old Scope failures ending at t+3m stay suppressed (no late alert after recovery).
	const gwOld = makeIncident({
		chainEnd: at(180),
		chainStart: at(0),
		error: Option.some('ResponseError (502 /api/identify)'),
		failedAt: at(180),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		service: '@deslop/stash-server'
	})
	const gwResolved = ActiveFaults.make({
		apps: [
			ActiveServiceFault.make({
				app: 'gateway',
				at: at(180),
				kind: 'down',
				reason: 'Exited with code 1',
				resolvedAt: Option.some(at(240)),
				since: at(0)
			})
		],
		disk: false,
		ram: false
	})
	assert.deepStrictEqual(
		Array.filter(scopeNotices([gwOld], at(250), Option.some(gwResolved)), notice => !notice.replaces),
		[]
	)
	// Even 20 minutes later, with no subsequent route pass, the old incident stays suppressed instead of firing late.
	assert.deepStrictEqual(
		Array.filter(scopeNotices([gwOld], at(1440), Option.some(gwResolved)), notice => !notice.replaces),
		[]
	)
	// A NEW failure after Deploy cleared (t+5m > resolvedAt + 30s) alerts immediately.
	const gwAfter = Incident.make(Struct.assign(gwOld, {chainEnd: at(300), failedAt: at(300)}))
	assert.strictEqual(
		Array.countBy(scopeNotices([gwAfter], at(310), Option.some(gwResolved)), notice => !notice.replaces),
		1
	)

	// Exposures.lasting from Deploy is suppressed while Deploy owns the address/proxy fault.
	const lasting = makeIncident({
		chainEnd: at(300),
		chainStart: at(240),
		error: Option.some('trips: Port 5109 is held by another process'),
		failedAt: at(300),
		failingSpan: 'Exposures.lasting',
		name: 'Exposures.reconcile',
		service: '@deslop/deploy-server'
	})
	const addressFault = ActiveFaults.make({
		apps: [
			ActiveServiceFault.make({
				app: 'trips',
				at: at(300),
				kind: 'address',
				reason: 'Port 5109 is held by another process',
				since: at(180)
			})
		],
		disk: false,
		ram: false
	})
	assert.deepStrictEqual(
		Array.filter(scopeNotices([lasting], at(300), Option.some(addressFault)), notice => !notice.replaces),
		[]
	)
	const tripsDown = ActiveFaults.make({
		apps: [ActiveServiceFault.make({app: 'trips', at: at(300), kind: 'down', reason: 'Stopped', since: at(180)})],
		disk: false,
		ram: false
	})
	assert.deepStrictEqual(
		Array.filter(scopeNotices([lasting], at(300), Option.some(tripsDown)), notice => !notice.replaces),
		[]
	)
	const stashDown = ActiveFaults.make({
		apps: [ActiveServiceFault.make({app: 'stash', at: at(300), kind: 'down', reason: 'Stopped', since: at(180)})],
		disk: false,
		ram: false
	})
	assert.strictEqual(
		Array.countBy(scopeNotices([lasting], at(300), Option.some(stashDown)), notice => !notice.replaces),
		1
	)
})

it('does not swallow outbound third-party timeouts during an app OOM or proxy fault', () => {
	const apnsTimeout = makeIncident({
		chainEnd: at(300),
		chainStart: at(180),
		error: Option.some('Connection timed out talking to api.push.apple.com'),
		failedAt: at(300),
		failingSpan: 'Apns.createChannel',
		failures: 3,
		name: 'Push.round',
		service: '@deslop/trips-server'
	})
	const tripsOom = ActiveFaults.make({
		apps: [
			ActiveServiceFault.make({app: 'trips', at: at(300), kind: 'crash', reason: 'Out of memory', since: at(120)})
		],
		disk: false,
		ram: false
	})
	const proxyFault = ActiveFaults.make({
		apps: [
			ActiveServiceFault.make({
				app: 'proxy',
				at: at(300),
				kind: 'address',
				reason: 'Caddy did not load the owned public exposures',
				since: at(120)
			})
		],
		disk: false,
		ram: false
	})
	assert.strictEqual(
		Array.countBy(scopeNotices([apnsTimeout], at(300), Option.some(tripsOom)), notice => !notice.replaces),
		1
	)
	assert.strictEqual(
		Array.countBy(scopeNotices([apnsTimeout], at(300), Option.some(proxyFault)), notice => !notice.replaces),
		1
	)
})

it('splits independent causes on the same route instead of collapsing or flipping alert ids', () => {
	function makeStep(input: {
		readonly error: string
		readonly failedAt: number
		readonly failingSpan: string
		readonly id: number
		readonly since: number
	}) {
		return StepFailures.make({
			again: 0,
			build: 1,
			chain: 1,
			chainEnd: at(input.failedAt),
			chainStart: at(0),
			clean: 0,
			during: 0,
			error: Option.some(input.error),
			failedAt: at(input.failedAt),
			failingSpan: input.failingSpan,
			failures: 3,
			name: 'Push.round',
			noted: Option.none(),
			runtime: 'server',
			sender: ServiceName.make('@deslop/trips-server'),
			service: ServiceName.make('@deslop/trips-server'),
			side: 'server',
			since: at(input.since),
			step: input.id,
			trace: Option.none(),
			updated: false,
			version: Option.some(ReleaseVersion.make('0.1.6503'))
		})
	}
	const split = incidentsOf(
		[
			makeStep({
				error: 'APNs created no channel: 403',
				failedAt: 120,
				failingSpan: 'Apns.createChannel',
				id: 1,
				since: 0
			}),
			makeStep({error: 'SQLITE_BUSY: database is locked', failedAt: 240, failingSpan: 'Db.query', id: 2, since: 150})
		],
		at(260)
	)
	assert.strictEqual(split.length, 2)
	const notices = scopeNotices(split, at(260))
	assert.deepStrictEqual(
		Array.map(notices, notice => `${notice.id} :: ${notice.title}`),
		[
			'fault:app:trips:Apns.createChannel :: Trips: APNs created no channel',
			'fault:app:trips:Db.query :: Trips: Database is locked'
		]
	)
})

it('alerts when Deploy stays unreachable and replaces that alert once Deploy answers again', () => {
	const down = applyPlan(makePhone(), scopeNotices([], at(180), Option.none(), Option.some(at(0))), at(180))
	assert.isTrue(
		String.startsWith(down.events[0] ?? '', 'time-sensitive fault:app:deploy:unreachable :: Deploy is unreachable')
	)
	const back = applyPlan(
		down.phone,
		scopeNotices([], at(240), Option.some(ActiveFaults.make({apps: [], disk: false, ram: false})), Option.none()),
		at(240)
	)
	assert.deepStrictEqual(back.events, ['passive fault:app:deploy:unreachable :: Deploy is back | Answering again.'])
})

it('never leaks private tokens, share paths, URLs or emails anywhere in the push payload including id and collapse id', () => {
	const privateErr = makeIncident({
		error: Option.some('Request to https://example.com/users/alice?api_key=secret123 failed for alice@example.com'),
		failingSpan: 'GET /share/opaque-secret-marker?token=secret123',
		name: 'GET /share/opaque-secret-marker?token=secret123',
		service: '@deslop/stash-server'
	})
	const [notice] = scopeNotices([privateErr], at(300))
	assert.isDefined(notice)
	const wire = `${notice.id} ${Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(noticePayload(notice))} ${collapseOf(notice.id)}`
	assert.isFalse(String.includes(wire, 'secret123'))
	assert.isFalse(String.includes(wire, 'opaque-secret-marker'))
	assert.isFalse(String.includes(wire, 'alice'))
	assert.isFalse(String.includes(wire, 'example.com'))
})
