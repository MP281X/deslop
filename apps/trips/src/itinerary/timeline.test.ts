import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Equal, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {ActivityPropsJson} from '#activities/contract.ts'
import {activeWindow, leavesIsland, seenOf} from '#activities/policy.ts'
import {projection} from '#activities/projection.ts'
import {journeysOf} from '#connections/shared.ts'
import {tripLines} from '#home/screen.ts'
import {legsOf} from '#itinerary/mcp.ts'
import {dayOf, itinerary} from '#itinerary/screen.ts'
import {tripsWidget} from '#itinerary/widget.ts'
import {CHECK_CONNECTION, stepOf} from '#journey/shared.ts'
import {alertsOf} from '#push/policy.ts'
import {Place, Reservation, Ride, RideId, RideTracking} from '#rides/contract.ts'
import {arrived} from '#rides/shared.ts'

const MILANO = Schema.decodeSync(Place)({city: 'Milano', name: 'Milano Centrale', timeZone: 'UTC'})
const BOLOGNA = Schema.decodeSync(Place)({city: 'Bologna', name: 'Bologna Centrale', timeZone: 'UTC'})
const FIRENZE = Schema.decodeSync(Place)({city: 'Firenze', name: 'Firenze Santa Maria Novella', timeZone: 'UTC'})
const FIUMICINO = Schema.decodeSync(Place)({city: 'Roma', code: 'FCO', name: 'Roma Fiumicino', timeZone: 'UTC'})
const HEATHROW = Schema.decodeSync(Place)({city: 'London', code: 'LHR', name: 'London Heathrow', timeZone: 'UTC'})

function at(time: string, day = 23) {
	return DateTime.makeUnsafe(`2026-11-${String.padStart(`${day}`, 2, '0')}T${time}:00Z`)
}

function live(checkedAt: DateTime.Utc, fields: Partial<typeof RideTracking.Encoded>) {
	const stamp = DateTime.toEpochMillis(checkedAt)
	return Option.some(
		Schema.decodeSync(RideTracking)({
			checkedAt: stamp,
			...(Predicate.isNotUndefined(fields.departureGate) && {gateCheckedAt: stamp}),
			state: 'scheduled',
			statusCheckedAt: stamp,
			...fields
		})
	)
}

function train(
	id: string,
	options: {
		readonly arrives: DateTime.Utc
		readonly boardingAt?: DateTime.Utc
		readonly departs: DateTime.Utc
		readonly from: Place
		readonly live?: Ride['live']
		readonly mode?: Ride['mode']
		readonly number: string
		readonly to: Place
	}
) {
	const mode = options.mode ?? 'train'
	return Ride.make({
		airline: mode === 'flight' ? 'British Airways' : 'Trenitalia',
		airlineCode: mode === 'flight' ? 'BA' : 'FR',
		arrives: options.arrives,
		boardingAt: Option.fromUndefinedOr(options.boardingAt),
		departs: options.departs,
		from: options.from,
		id: RideId.make(`00000000-0000-4000-8000-${String.padStart(id, 12, '0')}`),
		live: options.live ?? Option.none(),
		mode,
		number: options.number,
		reservation: Reservation.make({
			boardingPass: false,
			coach: Option.some('5'),
			seat: Option.some('12A'),
			status: 'confirmed'
		}),
		to: options.to
	})
}

// Snapshot what all five surfaces say at `now` for a given set of rides.
function fiveSurfaces(rides: readonly Ride[], now: DateTime.Utc, options: {readonly current?: boolean} = {}) {
	const board = itinerary(rides, now, options)
	return {
		alerts: Array.flatMap(rides, ride => alertsOf(ride, now, {rides})),
		appRides: Array.flatMap(tripLines(board, now, {past: false}), Struct.get('rides')),
		board,
		island: pipe(
			journeysOf(rides),
			Array.findFirst(journey => !leavesIsland(journey, rides, now, [])),
			Option.map(journey => projection(journey, stepOf(journey, now), now))
		),
		mcp: legsOf(rides, now),
		widget: tripsWidget(rides, now).scene.rides
	}
}

it('replays a 10:10 connection whose inbound arrives 10:30 minute by minute: all five surfaces agree and never say aboard', () => {
	// Train A: 09:00-10:00 booked, delayed to arrive 10:30. Train B: 10:10-11:29 punctual, Platform 4.
	function ridesAt(now: DateTime.Utc) {
		const aState = DateTime.isGreaterThanOrEqualTo(now, at('10:30')) ? ('arrived' as const) : ('airborne' as const)
		const bState = DateTime.isGreaterThanOrEqualTo(now, at('10:10')) ? ('airborne' as const) : ('scheduled' as const)
		return [
			train('1', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(now, {
					...(aState === 'arrived'
						? {arrivalActual: DateTime.toEpochMillis(at('10:30'))}
						: {arrivalEstimated: DateTime.toEpochMillis(at('10:30'))}),
					departureActual: DateTime.toEpochMillis(at('09:00')),
					state: aState
				}),
				number: '9611',
				to: BOLOGNA
			}),
			train('2', {
				arrives: at('11:29'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(now, {
					...(bState === 'airborne' && {departureActual: DateTime.toEpochMillis(at('10:10'))}),
					departureGate: '4',
					state: bState
				}),
				number: '3522',
				to: FIRENZE
			})
		]
	}

	// Minute-by-minute from 09:30 to 11:28 (every minute while aboard A and after A arrives at 10:30).
	for (const minute of Array.range(0, 118)) {
		const now = DateTime.addDuration(at('09:30'), Duration.minutes(minute))
		const state = fiveSurfaces(ridesAt(now), now)
		const appB = Option.getOrThrow(Array.findFirst(state.appRides, ride => ride.number === 'FR 3522'))
		const widgetB = Option.getOrThrow(Array.findFirst(state.widget, ride => String.endsWith(ride.link, '000000000002')))
		const mcpB = Option.getOrThrow(Array.findFirst(state.mcp, leg => leg.number === 'FR 3522'))
		const island = Option.getOrThrow(state.island)

		// 1. App NEVER claims aboard on missed Train B, and ALWAYS says Check connection in error tone.
		assert.isFalse(appB.aboard, `App falsely aboard at ${DateTime.formatIso(now)}`)
		assert.deepStrictEqual(Option.map(appB.left, Struct.get('text')), Option.some(CHECK_CONNECTION))
		assert.deepStrictEqual(Option.map(appB.left, Struct.get('tone')), Option.some(Option.some('error')))

		// 2. Widget marks Train B failed with Check connection.
		assert.deepStrictEqual(widgetB.failed, Option.some(CHECK_CONNECTION))

		// 3. Agents say Check connection (never "On time").
		assert.deepStrictEqual(mcpB.late, Option.none())
		assert.isTrue(
			Option.exists(mcpB.changes, list => Array.some(list, text => String.includes(text, CHECK_CONNECTION)))
		)

		// 4. Dynamic Island NEVER pretends aboard on Train B: before 10:30 shows Check connection on A.onward + B.problem; at/after 10:30 leads with B.problem = Check connection.
		const islandB = Option.getOrThrow(Array.findFirst(island.legs, leg => leg.title === 'FR 3522'))
		assert.deepStrictEqual(islandB.problem, Option.some(CHECK_CONNECTION))
		assert.strictEqual(island.done.verb, CHECK_CONNECTION)

		// 5. Alerts emit Check connection (value: 'missed') and NEVER delay/gate alerts for missed Train B.
		const bAlerts = Array.filter(state.alerts, alert => String.includes(alert.title, 'FR 3522'))
		assert.deepStrictEqual(
			Array.map(bAlerts, alert => [alert.category, Option.getOrUndefined(alert.value)]),
			[['connection', 'missed']]
		)
	}

	// At 10:30 specifically: check offline handover from the 10:00 Live Activity payload matches online 10:30!
	const payloadAt10 = Option.getOrThrow(fiveSurfaces(ridesAt(at('10:00')), at('10:00')).island)
	const payloadAt1030 = Option.getOrThrow(fiveSurfaces(ridesAt(at('10:30')), at('10:30')).island)
	assert.deepStrictEqual(seenOf(payloadAt10, at('10:30')), seenOf(payloadAt1030, at('10:30')))
})

function firstStep(state: ReturnType<typeof fiveSurfaces>) {
	return Option.getOrThrow(Option.flatMap(Array.head(state.appRides), Struct.get('step')))
}

function postOn(side: ReturnType<typeof firstStep>['to']) {
	return pipe(
		side,
		Option.flatMap(Struct.get('post')),
		Option.map(post => `${post.label} ${post.value}`)
	)
}

function firstChange(state: ReturnType<typeof fiveSurfaces>) {
	return Option.getOrThrow(Option.flatMap(Array.head(state.widget), Struct.get('change')))
}

function firstOnward(state: ReturnType<typeof fiveSurfaces>) {
	return Option.getOrThrow(Option.flatMap(Array.head(state.mcp), Struct.get('onward')))
}

function firstIslandLeg(state: ReturnType<typeof fiveSurfaces>, index = 0) {
	return Option.getOrThrow(Array.get(Option.getOrThrow(state.island).legs, index))
}

it('replays a delay that later recovers: missed flips back to tight then ok across all five surfaces', () => {
	function make(now: DateTime.Utc, eta: string) {
		return [
			train('1', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(now, {
					arrivalEstimated: DateTime.toEpochMillis(at(eta)),
					departureActual: DateTime.toEpochMillis(at('09:00')),
					state: 'airborne'
				}),
				number: '9611',
				to: BOLOGNA
			}),
			train('2', {
				arrives: at('11:30'),
				departs: at('10:15'),
				from: BOLOGNA,
				live: live(now, {departureGate: '9', state: 'scheduled'}),
				number: '3522',
				to: FIRENZE
			})
		]
	}

	// 09:10: ETA 10:25 -> missed
	const missed = fiveSurfaces(make(at('09:10'), '10:25'), at('09:10'))
	assert.strictEqual(Option.getOrThrow(firstStep(missed).wait).text, CHECK_CONNECTION)
	assert.strictEqual(firstChange(missed).text, CHECK_CONNECTION)
	assert.strictEqual(firstOnward(missed).status, 'missed')
	assert.deepStrictEqual(firstIslandLeg(missed, 1).problem, Option.some(CHECK_CONNECTION))

	// 09:30: ETA recovers to 10:08 -> 7 min tight (amber), Train B reachable again!
	const tight = fiveSurfaces(make(at('09:30'), '10:08'), at('09:30'))
	const tightStep = firstStep(tight)
	const tightWidget = firstChange(tight)
	const tightMcp = firstOnward(tight)
	assert.deepStrictEqual(
		[Option.map(tightStep.wait, wait => [wait.text, wait.tone]), postOn(tightStep.to)],
		[Option.some(['7\u00A0min', Option.some('warning')]), Option.some('Platform 9')]
	)
	assert.deepStrictEqual(
		[tightWidget.text, tightWidget.tone, Option.map(tightWidget.post, Struct.get('value'))],
		['7\u00A0min', Option.some('warning'), Option.some('9')]
	)
	assert.deepStrictEqual(
		[tightMcp.status, tightMcp.wait, tightMcp.platform],
		['tight', '7\u00A0min', Option.some('Platform 9')]
	)
	assert.deepStrictEqual(firstIslandLeg(tight, 1).problem, Option.none())

	// 09:45: ETA recovers to 10:00 -> 15 min ok (no warning tone), all 5 surfaces agree!
	const ok = fiveSurfaces(make(at('09:45'), '10:00'), at('09:45'))
	assert.deepStrictEqual(
		Option.map(firstStep(ok).wait, wait => [wait.text, wait.tone]),
		Option.some(['15\u00A0min', Option.some('healthy')])
	)
	assert.deepStrictEqual([firstChange(ok).text, firstChange(ok).tone], ['15\u00A0min', Option.none()])
	assert.deepStrictEqual([firstOnward(ok).status, firstOnward(ok).wait], ['ok', '15\u00A0min'])
	assert.deepStrictEqual(
		firstIslandLeg(ok).onward,
		Option.some({post: Option.none(), text: '15\u00A0min', tone: Option.none()})
	)
})

it('replays a cancellation of the onward leg across all five surfaces', () => {
	const now = at('09:20')
	const cancelled = fiveSurfaces(
		[
			train('1', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(now, {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'airborne'}),
				number: '9611',
				to: BOLOGNA
			}),
			train('2', {
				arrives: at('11:30'),
				departs: at('10:15'),
				from: BOLOGNA,
				live: live(now, {state: 'cancelled'}),
				number: '3522',
				to: FIRENZE
			})
		],
		now
	)
	assert.strictEqual(Option.getOrThrow(firstStep(cancelled).wait).text, 'Connection cancelled')
	assert.strictEqual(firstChange(cancelled).text, 'Connection cancelled')
	assert.strictEqual(firstOnward(cancelled).status, 'cancelled')
	assert.deepStrictEqual(
		firstIslandLeg(cancelled).onward,
		Option.some({post: Option.none(), text: 'Connection cancelled', tone: Option.some('error')})
	)
})

it('replays a diversion with a replacement across all five surfaces', () => {
	const divertedA = train('1', {
		arrives: at('10:00'),
		departs: at('09:00'),
		from: MILANO,
		live: live(at('09:05'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'diverted'}),
		number: '9611',
		to: BOLOGNA
	})
	const earlierReplacement = train('3', {
		arrives: at('09:40'),
		departs: at('08:40'),
		from: MILANO,
		live: live(at('09:05'), {departureActual: DateTime.toEpochMillis(at('08:40')), state: 'airborne'}),
		number: '9609',
		to: BOLOGNA
	})
	const replaced = fiveSurfaces(
		[
			divertedA,
			earlierReplacement,
			train('2', {
				arrives: at('11:30'),
				departs: at('10:20'),
				from: BOLOGNA,
				live: live(at('09:05'), {departureGate: '6', state: 'scheduled'}),
				number: '3522',
				to: FIRENZE
			})
		],
		at('09:05')
	)
	assert.deepStrictEqual(Option.map(replaced.board.next, Struct.get('number')), Option.some('FR 9609'))
	assert.strictEqual(Option.getOrThrow(Array.head(replaced.widget)).link, `/day/${earlierReplacement.id}`)
	assert.strictEqual(firstIslandLeg(replaced).title, 'FR 9609')
	assert.deepStrictEqual(
		firstIslandLeg(replaced).onward,
		Option.some({post: Option.none(), text: '40\u00A0min', tone: Option.none()})
	)
	assert.deepStrictEqual(firstOnward(replaced), {
		next: 'FR 3522',
		platform: Option.some('Platform 6'),
		station: 'Bologna Centrale',
		status: 'ok',
		wait: '40\u00A0min',
		was: Option.none()
	})
})

it('replays a change across midnight and offline across all five surfaces', () => {
	const nightA = train('1', {
		arrives: at('23:50', 23),
		departs: at('22:40', 23),
		from: MILANO,
		live: live(at('23:10', 23), {departureActual: DateTime.toEpochMillis(at('22:40', 23)), state: 'airborne'}),
		number: '9737',
		to: BOLOGNA
	})
	const nightB = train('2', {
		arrives: at('02:10', 24),
		departs: at('00:25', 24),
		from: BOLOGNA,
		live: live(at('23:10', 23), {departureGate: '11', state: 'scheduled'}),
		number: '3522',
		to: FIRENZE
	})
	const midnight = fiveSurfaces([nightA, nightB], at('23:10', 23))
	assert.deepStrictEqual(
		[Option.getOrThrow(firstStep(midnight).wait).text, postOn(firstStep(midnight).to)],
		['35\u00A0min', Option.some('Platform 11')]
	)
	assert.deepStrictEqual(
		[firstOnward(midnight).wait, firstOnward(midnight).platform],
		['35\u00A0min', Option.some('Platform 11')]
	)
	assert.deepStrictEqual(
		firstIslandLeg(midnight).onward,
		Option.some({post: Option.none(), text: '35\u00A0min', tone: Option.none()})
	)

	// Offline (current: false): cached platform is last seen (quiet/seenAt), never fresh, while wait stays accurate.
	const offline = fiveSurfaces([nightA, nightB], at('23:15', 23), {current: false})
	assert.deepStrictEqual(
		[
			Option.getOrThrow(firstStep(offline).wait).text,
			pipe(
				firstStep(offline).to,
				Option.flatMap(Struct.get('post')),
				Option.map(p => [p.value, p.quiet, p.seenAt])
			)
		],
		['35\u00A0min', Option.some(['11', true, Option.some('23:10')])]
	)
})

it('replays a flight after a train with the 30-minute tight threshold and Gate label', () => {
	const flightAfterTrain = fiveSurfaces(
		[
			train('4', {
				arrives: at('11:00'),
				departs: at('08:00'),
				from: MILANO,
				live: live(at('10:30'), {
					arrivalEstimated: DateTime.toEpochMillis(at('11:20')),
					departureActual: DateTime.toEpochMillis(at('08:00')),
					state: 'airborne'
				}),
				number: '9611',
				to: FIUMICINO
			}),
			train('5', {
				arrives: at('13:30'),
				boardingAt: at('11:15'),
				departs: at('11:45'),
				from: FIUMICINO,
				live: live(at('10:30'), {departureGate: 'E38', state: 'scheduled'}),
				mode: 'flight',
				number: '553',
				to: HEATHROW
			})
		],
		at('10:30')
	)
	const step = firstStep(flightAfterTrain)
	assert.deepStrictEqual(
		[Option.map(step.wait, wait => [wait.text, wait.tone]), postOn(step.to)],
		[Option.some(['25\u00A0min', Option.some('warning')]), Option.some('Gate E38')]
	)
	// The Island marks the ride that is changed onto, never the first.
	assert.deepStrictEqual(
		Array.map([firstIslandLeg(flightAfterTrain, 0), firstIslandLeg(flightAfterTrain, 1)], Struct.get('changes')),
		[Option.none(), Option.some(true)]
	)
	assert.deepStrictEqual(firstOnward(flightAfterTrain), {
		next: 'BA 553',
		platform: Option.some('Gate E38'),
		station: 'Roma Fiumicino',
		status: 'tight',
		wait: '25\u00A0min',
		was: Option.some('was 45\u00A0min')
	})
	assert.deepStrictEqual(
		firstIslandLeg(flightAfterTrain).onward,
		Option.some({post: Option.none(), text: '25\u00A0min', tone: Option.some('warning')})
	)
})

it('ends an airborne train hold 30 minutes after arrival instead of inheriting the flight two-hour hold', () => {
	const airborneTrain = train('9', {
		arrives: at('11:00'),
		departs: at('09:00'),
		from: MILANO,
		live: live(at('10:30'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'airborne'}),
		number: '9611',
		to: BOLOGNA
	})
	// Still held at +30 min, released at +31 min (NOT held for 2 hours).
	assert.isFalse(arrived(airborneTrain, at('11:30')))
	assert.isTrue(arrived(airborneTrain, at('11:31')))
	assert.isTrue(Option.isSome(activeWindow([airborneTrain], at('11:30'), [])))
	assert.isTrue(Option.isNone(activeWindow([airborneTrain], at('11:31'), [])))

	// Flights still keep their two-hour hold.
	const airborneFlight = train('10', {
		arrives: at('11:00'),
		departs: at('09:00'),
		from: FIUMICINO,
		live: live(at('10:30'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'airborne'}),
		mode: 'flight',
		number: '553',
		to: HEATHROW
	})
	assert.isFalse(arrived(airborneFlight, at('12:59')))
	assert.isTrue(arrived(airborneFlight, at('13:01')))

	// Live Activity payload stays within 2,800 bytes and sends no update when nothing changed (#1658).
	const pair = [
		airborneTrain,
		train('11', {
			arrives: at('12:30'),
			departs: at('11:20'),
			from: BOLOGNA,
			live: live(at('10:30'), {departureGate: '9', state: 'scheduled'}),
			number: '3522',
			to: FIRENZE
		})
	] as const
	const firstProps = projection(pair, stepOf(pair, at('10:30')), at('10:30'))
	const secondProps = projection(pair, stepOf(pair, at('10:32')), at('10:32'))
	assert.isAtMost(
		new TextEncoder().encode(
			Schema.encodeSync(Schema.fromJsonString(Schema.String))(Schema.encodeSync(ActivityPropsJson)(firstProps))
		).length,
		2800
	)
	assert.isTrue(Equal.equals(seenOf(firstProps, at('10:32')), seenOf(secondProps, at('10:32'))))
})

it('opens empty across app and widget once every trip is past, while keeping past trips and deep links reachable', () => {
	const ended = train('12', {
		arrives: at('10:00'),
		departs: at('08:30'),
		from: MILANO,
		live: live(at('10:00'), {
			arrivalActual: DateTime.toEpochMillis(at('10:00')),
			departureActual: DateTime.toEpochMillis(at('08:30')),
			state: 'arrived'
		}),
		number: '9515',
		to: BOLOGNA
	})

	// Within the 1-hour post-arrival hold: still active on Home and widget.
	const holding = fiveSurfaces([ended], at('10:45'))
	assert.deepStrictEqual(Option.map(holding.board.next, Struct.get('id')), Option.some(ended.id))
	assert.strictEqual(holding.appRides.length, 1)

	// After the 1-hour post-arrival hold: calm empty state on Home and widget, past list & deep link still work.
	const past = fiveSurfaces([ended], at('11:05'))
	assert.deepStrictEqual(past.board.next, Option.none())
	assert.deepStrictEqual(past.appRides, [])
	assert.deepStrictEqual(past.widget, [])
	assert.strictEqual(tripsWidget([ended], at('11:05')).link, '/')
	assert.strictEqual(tripLines(past.board, at('11:05'), {past: true}).length, 1)
	assert.isTrue(Option.isSome(dayOf(past.board, ended.id)))
})

it('never fires false missed connection when inbound report is silent or lagging, and agrees offline', () => {
	// Operator silent since 09:50 on an on-time 10:00 arrival; B leaves 10:10; now 10:12 (and offline).
	const offlineState = fiveSurfaces(
		[
			train('20', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(at('09:50'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'airborne'}),
				number: '9611',
				to: BOLOGNA
			}),
			train('21', {
				arrives: at('11:30'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(at('09:50'), {departureGate: '4', state: 'scheduled'}),
				number: '3522',
				to: FIRENZE
			})
		],
		at('10:12'),
		{current: false}
	)
	const appB = Option.getOrThrow(Array.findFirst(offlineState.appRides, ride => ride.number === 'FR 3522'))
	assert.isTrue(appB.aboard)
	assert.deepStrictEqual(offlineState.alerts, [])
	assert.deepStrictEqual(firstIslandLeg(offlineState).problem, Option.none())

	// Normal 1-min lag: A report at 10:09 due 10:08, B leaves 10:10, now 10:10 -> tight, NOT missed.
	const lagState = fiveSurfaces(
		[
			train('22', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(at('10:09'), {
					arrivalEstimated: DateTime.toEpochMillis(at('10:08')),
					departureActual: DateTime.toEpochMillis(at('09:00')),
					state: 'airborne'
				}),
				number: '9611',
				to: BOLOGNA
			}),
			train('23', {
				arrives: at('11:30'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(at('10:09'), {departureGate: '4', state: 'scheduled'}),
				number: '3522',
				to: FIRENZE
			})
		],
		at('10:10')
	)
	assert.strictEqual(firstOnward(lagState).status, 'tight')
	assert.isFalse(Array.some(lagState.alerts, alert => Option.contains(alert.value, 'missed')))
})

it('keeps a diverted inbound onward leg from showing aboard, keeps a missed leg from turning Arrived, and propagates misses', () => {
	// 1. Diverted inbound A, onward B leaves 10:10, now 10:12 -> B is missed across all 5 surfaces (never aboard, never On time).
	const divertedState = fiveSurfaces(
		[
			train('24', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(at('10:00'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'diverted'}),
				number: '9611',
				to: BOLOGNA
			}),
			train('25', {
				arrives: at('11:30'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(at('10:12'), {
					departureActual: DateTime.toEpochMillis(at('10:10')),
					departureGate: '4',
					state: 'airborne'
				}),
				number: '3522',
				to: FIRENZE
			})
		],
		at('10:12')
	)
	const appDivB = Option.getOrThrow(Array.findFirst(divertedState.appRides, ride => ride.number === 'FR 3522'))
	assert.isFalse(appDivB.aboard)
	assert.deepStrictEqual(Option.map(appDivB.left, Struct.get('text')), Option.some(CHECK_CONNECTION))
	assert.deepStrictEqual(Option.getOrThrow(Array.head(divertedState.widget)).failed, Option.some(CHECK_CONNECTION))
	assert.deepStrictEqual(Option.getOrThrow(Array.head(divertedState.mcp)).late, Option.none())
	assert.deepStrictEqual(firstIslandLeg(divertedState).problem, Option.some(CHECK_CONNECTION))

	// 2. Missed train B (10:10-11:00) at 11:00 NEVER becomes Arrived, and onward C (11:20) is also missed; replacement R (11:05 from Bologna) starts its own journey and leads immediately.
	const lateA = train('26', {
		arrives: at('10:00'),
		departs: at('09:00'),
		from: MILANO,
		live: live(at('10:30'), {
			arrivalActual: DateTime.toEpochMillis(at('10:30')),
			departureActual: DateTime.toEpochMillis(at('09:00')),
			state: 'arrived'
		}),
		number: '9611',
		to: BOLOGNA
	})
	const missedB = train('27', {
		arrives: at('11:00'),
		departs: at('10:10'),
		from: BOLOGNA,
		live: live(at('11:00'), {
			arrivalActual: DateTime.toEpochMillis(at('11:00')),
			departureActual: DateTime.toEpochMillis(at('10:10')),
			state: 'arrived'
		}),
		number: '3522',
		to: FIRENZE
	})
	const onwardC = train('28', {
		arrives: at('13:00'),
		departs: at('11:20'),
		from: FIRENZE,
		number: '9555',
		to: FIUMICINO
	})
	const afterArrivalMissed = fiveSurfaces([lateA, missedB], at('11:00'))
	assert.deepStrictEqual(afterArrivalMissed.island, Option.none())
	assert.strictEqual(
		projection([lateA, missedB], stepOf([lateA, missedB], at('11:00')), at('11:00')).done.verb,
		CHECK_CONNECTION
	)
	assert.notStrictEqual(Option.map(afterArrivalMissed.board.next, Struct.get('id')), Option.some(missedB.id))

	const appC = Option.getOrThrow(
		Array.findFirst(fiveSurfaces([lateA, missedB, onwardC], at('10:35')).appRides, ride => ride.number === 'FR 9555')
	)
	assert.deepStrictEqual(Option.map(appC.left, Struct.get('text')), Option.some(CHECK_CONNECTION))

	const withReplacement = fiveSurfaces(
		[
			lateA,
			missedB,
			train('29', {arrives: at('12:00'), departs: at('11:05'), from: BOLOGNA, number: '3524', to: FIRENZE})
		],
		at('10:35')
	)
	assert.deepStrictEqual(Option.map(withReplacement.board.next, Struct.get('number')), Option.some('FR 3524'))
	assert.isFalse(Array.some(withReplacement.alerts, alert => String.includes(alert.title, 'FR 3524')))
})

it('keeps the platform visible when onward is still waiting at the platform, and matches <1 min alerts under 30s', () => {
	// A arrived 10:11, B booked 10:10 has fresh 10:12 report still scheduled -> Platform 4 visible, Check departure!
	const appWaitB = Option.getOrThrow(
		Array.findFirst(
			fiveSurfaces(
				[
					train('30', {
						arrives: at('10:00'),
						departs: at('09:00'),
						from: MILANO,
						live: live(at('10:11'), {
							arrivalActual: DateTime.toEpochMillis(at('10:11')),
							departureActual: DateTime.toEpochMillis(at('09:00')),
							state: 'arrived'
						}),
						number: '9611',
						to: BOLOGNA
					}),
					train('31', {
						arrives: at('11:30'),
						departs: at('10:10'),
						from: BOLOGNA,
						live: live(at('10:12'), {departureGate: '4', state: 'scheduled'}),
						number: '3522',
						to: FIRENZE
					})
				],
				at('10:12')
			).appRides,
			ride => ride.number === 'FR 3522'
		)
	)
	assert.deepStrictEqual(Option.map(appWaitB.left, Struct.get('text')), Option.some('Check departure'))
	assert.deepStrictEqual(postOn(Option.flatMap(appWaitB.step, Struct.get('to'))), Option.some('Platform 4'))

	// Under 30 seconds to change (20s gap): alert says "<1 min to change", never "Check connection".
	const connAlert = Option.getOrThrow(
		Array.findFirst(
			fiveSurfaces(
				[
					train('32', {
						arrives: at('10:00'),
						departs: at('09:00'),
						from: MILANO,
						live: live(at('09:30'), {
							arrivalEstimated: DateTime.toEpochMillis(DateTime.addDuration(at('10:09'), Duration.seconds(40))),
							departureActual: DateTime.toEpochMillis(at('09:00')),
							state: 'airborne'
						}),
						number: '9611',
						to: BOLOGNA
					}),
					train('33', {
						arrives: at('11:30'),
						departs: at('10:10'),
						from: BOLOGNA,
						live: live(at('09:30'), {state: 'scheduled'}),
						number: '3522',
						to: FIRENZE
					})
				],
				at('09:30')
			).alerts,
			alert => alert.category === 'connection'
		)
	)
	assert.strictEqual(connAlert.title, '<1\u00A0min to change for FR 3522')
	assert.deepStrictEqual(connAlert.value, Option.some('0'))
})

it('preserves an evening return after a morning miss, ignores next-week bookings, and keeps confirmed misses sticky', () => {
	const lateA = train('40', {
		arrives: at('10:00'),
		departs: at('09:00'),
		from: MILANO,
		live: live(at('10:30'), {
			arrivalActual: DateTime.toEpochMillis(at('10:30')),
			departureActual: DateTime.toEpochMillis(at('09:00')),
			state: 'arrived'
		}),
		number: '9611',
		to: BOLOGNA
	})
	const missedB = train('41', {
		arrives: at('11:30'),
		departs: at('10:10'),
		from: BOLOGNA,
		live: live(at('10:30'), {departureActual: DateTime.toEpochMillis(at('10:10')), state: 'airborne'}),
		number: '3522',
		to: FIRENZE
	})
	// 1. Evening return at 20:00 (delayed to 20:15, Platform 7) keeps its platform and alerts; never marked missed.
	const evening = fiveSurfaces(
		[
			lateA,
			missedB,
			train('42', {
				arrives: at('21:30'),
				departs: at('20:00'),
				from: FIRENZE,
				live: live(at('19:50'), {
					departureEstimated: DateTime.toEpochMillis(at('20:15')),
					departureGate: '7',
					state: 'scheduled'
				}),
				number: '9660',
				to: MILANO
			})
		],
		at('19:50')
	)
	const appEvening = Option.getOrThrow(Array.findFirst(evening.appRides, ride => ride.number === 'FR 9660'))
	assert.deepStrictEqual(postOn(Option.flatMap(appEvening.step, Struct.get('to'))), Option.some('Platform 7'))
	assert.isTrue(
		Array.some(evening.alerts, alert => alert.category === 'gate' && String.includes(alert.title, 'FR 9660'))
	)
	assert.isTrue(
		Array.some(evening.alerts, alert => alert.category === 'delay' && String.includes(alert.title, 'FR 9660'))
	)

	// 2. A booking next week from Bologna does NOT hide missed B today.
	const nextWeek = fiveSurfaces(
		[
			lateA,
			missedB,
			train('43', {arrives: at('12:00', 30), departs: at('11:00', 30), from: BOLOGNA, number: '3528', to: FIRENZE})
		],
		at('10:35')
	)
	assert.deepStrictEqual(Option.map(nextWeek.board.next, Struct.get('id')), Option.some(missedB.id))

	// 3. Confirmed still moving at 10:12 (past B's 10:10 departure) stays missed at 10:20 after reports go silent.
	const sticky = fiveSurfaces(
		[
			train('44', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(at('10:12'), {
					arrivalEstimated: DateTime.toEpochMillis(at('10:08')),
					departureActual: DateTime.toEpochMillis(at('09:00')),
					state: 'airborne'
				}),
				number: '9611',
				to: BOLOGNA
			}),
			train('45', {
				arrives: at('11:30'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(at('10:12'), {departureActual: DateTime.toEpochMillis(at('10:10')), state: 'airborne'}),
				number: '3522',
				to: FIRENZE
			})
		],
		at('10:20')
	)
	assert.isFalse(Option.getOrThrow(Array.findFirst(sticky.appRides, ride => ride.number === 'FR 3522')).aboard)
})

it('keeps missed flights from landing, handles same-city replacements, and aligns all surfaces after arrival and offline', () => {
	// 1. Missed flight stays Check connection after landing (state: 'landed').
	const landedFlight = fiveSurfaces(
		[
			train('46', {
				arrives: at('10:00'),
				departs: at('08:00'),
				from: MILANO,
				live: live(at('10:50'), {
					arrivalActual: DateTime.toEpochMillis(at('10:50')),
					departureActual: DateTime.toEpochMillis(at('08:00')),
					state: 'arrived'
				}),
				number: '9611',
				to: FIUMICINO
			}),
			train('47', {
				arrives: at('12:30'),
				departs: at('10:40'),
				from: FIUMICINO,
				live: live(at('12:30'), {
					arrivalActual: DateTime.toEpochMillis(at('12:30')),
					departureActual: DateTime.toEpochMillis(at('10:40')),
					state: 'landed'
				}),
				mode: 'flight',
				number: '553',
				to: HEATHROW
			})
		],
		at('12:30')
	)
	assert.deepStrictEqual(landedFlight.mcp, [])
	assert.deepStrictEqual(landedFlight.widget, [])
	assert.strictEqual(
		Option.getOrThrow(
			Array.findFirst(Option.getOrThrow(Array.head(landedFlight.board.days)).legs, leg => leg.number === 'BA 553')
		).phase,
		'missed'
	)

	// 2. Same-city replacement with a different station name ("Bologna C.le") splits off missed B and leads immediately.
	const bolognaShort = Schema.decodeSync(Place)({city: 'Bologna', name: 'Bologna C.le', timeZone: 'UTC'})
	const sameCity = fiveSurfaces(
		[
			train('48', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(at('10:30'), {
					arrivalActual: DateTime.toEpochMillis(at('10:30')),
					departureActual: DateTime.toEpochMillis(at('09:00')),
					state: 'arrived'
				}),
				number: '9611',
				to: BOLOGNA
			}),
			train('49', {
				arrives: at('11:30'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(at('10:30'), {departureActual: DateTime.toEpochMillis(at('10:10')), state: 'airborne'}),
				number: '3522',
				to: FIRENZE
			}),
			train('50', {
				arrives: at('12:40'),
				departs: at('11:35'),
				from: bolognaShort,
				live: live(at('10:35'), {departureGate: '3', state: 'scheduled'}),
				number: '3526',
				to: FIRENZE
			})
		],
		at('10:35')
	)
	assert.deepStrictEqual(Option.map(sameCity.board.next, Struct.get('number')), Option.some('FR 3526'))
	assert.isFalse(
		Array.some(sameCity.alerts, alert => alert.category === 'connection' && String.includes(alert.title, 'FR 3526'))
	)

	// 3. Offline since 09:50 at 10:12: app (current: false) leads with B aboard, matching offline widget & island.
	const offlineNext = fiveSurfaces(
		[
			train('51', {
				arrives: at('10:00'),
				departs: at('09:00'),
				from: MILANO,
				live: live(at('09:50'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'airborne'}),
				number: '9611',
				to: BOLOGNA
			}),
			train('52', {
				arrives: at('11:30'),
				departs: at('10:10'),
				from: BOLOGNA,
				live: live(at('09:50'), {departureGate: '4', state: 'scheduled'}),
				number: '3522',
				to: FIRENZE
			})
		],
		at('10:12'),
		{current: false}
	)
	assert.deepStrictEqual(Option.map(offlineNext.board.next, Struct.get('number')), Option.some('FR 3522'))

	// 4. Diverted morning train + evening return at 20:00: evening return keeps Platform 7 and alerts with no false Check connection in agents.
	const mcpReturn = Option.getOrThrow(
		Array.findFirst(
			fiveSurfaces(
				[
					train('53', {
						arrives: at('10:00'),
						departs: at('09:00'),
						from: MILANO,
						live: live(at('09:30'), {departureActual: DateTime.toEpochMillis(at('09:00')), state: 'diverted'}),
						number: '9611',
						to: BOLOGNA
					}),
					train('54', {
						arrives: at('21:30'),
						departs: at('20:00'),
						from: BOLOGNA,
						live: live(at('19:50'), {
							departureEstimated: DateTime.toEpochMillis(at('20:15')),
							departureGate: '7',
							state: 'scheduled'
						}),
						number: '9660',
						to: MILANO
					})
				],
				at('19:50')
			).mcp,
			leg => leg.number === 'FR 9660'
		)
	)
	assert.deepStrictEqual(mcpReturn.platform, Option.some('Platform 7'))
	assert.deepStrictEqual(mcpReturn.changes, Option.none())
})
