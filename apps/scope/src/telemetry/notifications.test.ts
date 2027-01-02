import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Record, Redacted, String, Struct} from 'effect'

import {NoticeId, Registered, Step} from '@deslop/runtime/server/notifications'
import type {Receipt} from '@deslop/runtime/server/notifications'
import {ApnsToken} from '@deslop/runtime/shared/apns'
import {ActiveFaults, ActiveServiceFault} from '@deslop/runtime/shared/faults'

import {ReleaseVersion, ServiceName} from './contract.ts'
import {Incident} from './incidents.ts'
import {scopeNotices} from './notifications.ts'

const BASE = DateTime.makeUnsafe('2026-12-28T16:21:54Z')

function at(seconds: number) {
	return DateTime.add(BASE, {seconds})
}

function makeIncident(
	overrides: Omit<Partial<Incident>, 'service'> & {readonly name: string; readonly service: string}
) {
	const service = ServiceName.make(overrides.service)
	return Incident.make({
		chainEnd: at(250),
		chainStart: at(0),
		clean: 0,
		error: Option.none(),
		failedAt: at(250),
		failingSpan: overrides.name,
		failures: 5,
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
		String.startsWith(
			step1.events[0] ?? '',
			'active fault:shared:POST /api/identify:Data in an unexpected shape :: Trips: Data in an unexpected shape'
		)
	)

	// Minute 2: Deploy joins — replaces the same notification passively without opening a second alert.
	const step2 = applyPlan(step1.phone, scopeNotices([tripsMcp, deployMcp], at(80)), at(80))
	assert.strictEqual(step2.events.length, 1)
	assert.isTrue(
		String.startsWith(
			step2.events[0] ?? '',
			'passive fault:shared:POST /api/identify:Data in an unexpected shape :: POST /api/identify: Data in an unexpected shape'
		)
	)

	// Minute 3-4: Stash and both GET /* routes join (104 failures total) — still the same single alert, no extra push.
	const all5 = [tripsMcp, deployMcp, stashMcp, stashWeb, tripsWeb]
	const step3 = applyPlan(step2.phone, scopeNotices(all5, at(260)), at(260))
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
		'passive fault:shared:POST /api/identify:Data in an unexpected shape :: POST /api/identify works again | Deploy, Stash, Trips · passed since it last failed'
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

	// Same shared step with two different non-outage causes also stays two alerts.
	const shapeErr = makeIncident({
		error: Option.some('Missing key'),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		service: '@deslop/trips-server'
	})
	const sslErr = makeIncident({
		error: Option.some('SSL certificate problem'),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		service: '@deslop/stash-server'
	})
	assert.strictEqual(scopeNotices([shapeErr, sslErr], at(300)).length, 2)
})

it('suppresses Scope symptoms already covered by an active Deploy alert, never unrelated faults or when Deploy is down', () => {
	const tripsRoute = makeIncident({
		chainEnd: at(300),
		chainStart: at(240),
		error: Option.some('ECONNREFUSED'),
		failedAt: at(300),
		failingSpan: 'Flights.read',
		name: 'GET /rides',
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
	const preExistingTrips = makeIncident({
		chainEnd: at(300),
		chainStart: DateTime.subtract(BASE, {minutes: 30}),
		error: Option.some('APNs created no channel: 403'),
		failedAt: at(300),
		failingSpan: 'Apns.createChannel',
		name: 'Push.round',
		service: '@deslop/trips-server',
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

	// Deploy covers tripsRoute (same app, overlapping time & release), NOT stashUnrelated or preExistingTrips (>10m earlier).
	assert.deepStrictEqual(
		Array.map(
			scopeNotices([tripsRoute, stashUnrelated, preExistingTrips], at(300), Option.some(deploy)),
			Struct.get('id')
		),
		[NoticeId.make('fault:app:stash:Sources.fetch'), NoticeId.make('fault:app:trips:Apns.createChannel')]
	)

	// When Deploy is down (Option.none()), Scope suppresses nothing and alerts on all three.
	assert.strictEqual(scopeNotices([tripsRoute, stashUnrelated, preExistingTrips], at(300), Option.none()).length, 3)

	// When Gateway is down in Deploy, cascading POST /api/identify failures are covered by Deploy's Gateway alert.
	const identify = makeIncident({
		chainEnd: at(300),
		chainStart: at(250),
		error: Option.some('ResponseError (502 /api/identify)'),
		failedAt: at(300),
		failingSpan: 'POST /api/identify',
		name: 'POST /mcp',
		service: '@deslop/stash-server'
	})
	const gatewayDown = ActiveFaults.make({
		apps: [
			ActiveServiceFault.make({
				app: 'gateway',
				at: at(300),
				kind: 'down',
				reason: 'Can’t open its database',
				since: at(240),
				version: Option.none()
			})
		],
		disk: false,
		ram: false
	})
	assert.deepStrictEqual(scopeNotices([identify], at(300), Option.some(gatewayDown)), [])
	// Once Gateway is back up in Deploy, if POST /api/identify still fails, Scope alerts immediately.
	assert.strictEqual(
		scopeNotices([identify], at(300), Option.some(ActiveFaults.make({apps: [], disk: false, ram: false}))).length,
		1
	)
})

it('never leaks private tokens, URLs or emails into alert text', () => {
	const privateErr = makeIncident({
		error: Option.some('Request to https://example.com/users/alice?api_key=secret123 failed for alice@example.com'),
		failingSpan: 'GET /users/alice?token=secret123',
		name: 'GET /users/alice?token=secret123',
		service: '@deslop/stash-server'
	})
	const [notice] = scopeNotices([privateErr], at(300))
	const text = `${notice?.title ?? ''} ${notice?.body ?? ''}`
	assert.isFalse(String.includes(text, 'secret123'))
	assert.isFalse(String.includes(text, 'alice'))
	assert.isFalse(String.includes(text, 'example.com'))
})
