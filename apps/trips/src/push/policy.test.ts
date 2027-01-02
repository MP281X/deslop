import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Predicate, Redacted, Schema, String, Struct, pipe} from 'effect'

import {Registered} from '@deslop/runtime/server/notifications'
import {ApnsToken} from '@deslop/runtime/shared/apns'

import type {AlertCategory} from './contract.ts'
import {alertsOf} from './policy.ts'
import type {Alert, AlertContext} from './policy.ts'

import {Activity, ActivityProps, ChannelId} from '#activities/contract.ts'
import {expiredActivities, holds, leavesIsland, noticeOf, ridingOf, showPlan} from '#activities/policy.ts'
import {stepIn} from '#connections/shared.ts'
import {dayTimeline} from '#itinerary/shared.ts'
import {RideId, Ride, RideTracking, Place, Reservation} from '#rides/contract.ts'

const NO_CONTEXT: AlertContext = {rides: []}

const DEPARTS = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
const RIDE = Struct.pick(
	Ride.make({
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.addDuration(DEPARTS, Duration.hours(2.5)),
		boardingAt: Option.none(),
		departs: DEPARTS,
		from: Schema.decodeSync(Place)({code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}),
		id: RideId.make('7f0c8f8e-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'flight',
		number: '553',
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'})
	}),
	Struct.keys(Ride.fields)
)
const CANCELLED = Reservation.make({boardingPass: false, status: 'cancelled'})
const PHONE = Registered.make({
	receipts: [],
	session: Option.none(),
	starts: Option.some('xyz.mp281x.trips'),
	token: Redacted.make(ApnsToken.make(String.repeat('a', 32)))
})
const STARTER = {bundle: 'xyz.mp281x.trips', device: PHONE}
const ACTIVITY = {
	bundle: 'xyz.mp281x.trips' as const,
	channel: ChannelId.make('current'),
	endedAt: Option.none<DateTime.Utc>(),
	leg: 'departure' as const,
	props: Option.some(
		ActivityProps.make({
			done: {glyph: 'airplane.arrival', verb: 'Landed'},
			freshUntil: Option.none(),
			legs: [],
			phase: 'gate'
		})
	),
	rideId: RIDE.id,
	startedAt: DEPARTS
}

// An alert of the ride; the words never decide whether it is told again.
function alertOf(category: AlertCategory, value: string) {
	return {body: '', category, title: `${category} ${value}`, value: Option.some(value)} satisfies Alert
}

function carried(phone: Registered, alert: Alert) {
	return ridingOf(phone, [noticeOf(RIDE.id, alert)], DEPARTS)
}

// Whether the phone is owed an alert after its activities carried `told`, oldest first.
function owes(told: readonly Alert[], alert: Alert) {
	return pipe(
		told,
		Array.reduce(PHONE, (phone, next) =>
			Option.match(carried(phone, next), {onNone: () => phone, onSome: Struct.get('told')})
		),
		phone => Option.isSome(carried(phone, alert))
	)
}

it('announces a platform change and a twenty-minute delay of a train once each', () => {
	const checked = DateTime.toEpochMillis(DateTime.subtractDuration(DEPARTS, Duration.hours(1)))
	const alerts = alertsOf(
		Ride.make({
			...RIDE,
			live: Option.some(
				Schema.decodeSync(RideTracking)({
					checkedAt: checked,
					departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(DEPARTS, Duration.minutes(20))),
					departureGate: 'B12',
					gateCheckedAt: checked,
					previousGate: 'A3',
					state: 'scheduled',
					statusCheckedAt: checked
				})
			),
			mode: 'train'
		}),
		DateTime.subtractDuration(DEPARTS, Duration.hours(1)),
		NO_CONTEXT
	)
	assert.deepStrictEqual(
		Array.map(alerts, alert => ({category: alert.category, value: Option.getOrUndefined(alert.value)})),
		[
			{category: 'gate', value: 'B12'},
			{category: 'delay', value: '20'}
		]
	)
	assert.strictEqual(alerts[0]?.title, 'BA 553 · Platform A3 → B12')
	assert.deepStrictEqual(
		Array.map(alerts, alert => owes([alertOf('gate', 'B12'), alertOf('delay', '20')], alert)),
		[false, false]
	)
})

it('reannounces a gate returning to an earlier value but remembers every delay step', () => {
	const gate = alertOf('gate', 'B12')
	const delay = alertOf('delay', '15')
	assert.isTrue(owes([gate, alertOf('gate', 'A3')], gate))
	assert.isFalse(owes([alertOf('gate', 'A3'), gate], gate))
	assert.isFalse(owes([delay, alertOf('delay', '30')], delay))
	assert.isTrue(owes([alertOf('delay', '30')], delay))
})

it('refreshes a covering activity or launches a new one per app while an ended leg stays ended', () => {
	const window = {end: DateTime.addDuration(DEPARTS, Duration.hours(1)), leg: 'departure' as const, start: DEPARTS}
	assert.isTrue(holds(Activity.make(ACTIVITY), window))
	assert.isFalse(
		holds(Activity.make({...ACTIVITY, startedAt: DateTime.subtractDuration(DEPARTS, Duration.hours(8))}), window)
	)
	assert.isFalse(
		holds(
			Activity.make({...ACTIVITY, endedAt: Option.some(DateTime.subtractDuration(DEPARTS, Duration.seconds(1)))}),
			window
		)
	)
	const ended = Activity.make({
		...ACTIVITY,
		bundle: 'xyz.mp281x.trips.dev',
		channel: ChannelId.make('ended'),
		endedAt: Option.some(DEPARTS)
	})
	assert.deepStrictEqual(
		Array.map(
			showPlan(
				[STARTER, {...STARTER, bundle: 'xyz.mp281x.trips.dev'}],
				[Activity.make(ACTIVITY), ended],
				[RIDE],
				window
			),
			plan => [Option.isSome(plan.covering), plan.target.bundle]
		),
		[[true, 'xyz.mp281x.trips']]
	)
	assert.deepStrictEqual(showPlan([STARTER], [], [RIDE], window), [{covering: Option.none(), target: STARTER}])
	const cancelled = Ride.make({...RIDE, reservation: CANCELLED})
	assert.deepStrictEqual(showPlan([STARTER], [], [cancelled], window), [])
	assert.deepStrictEqual(showPlan([STARTER], [Activity.make(ACTIVITY)], [cancelled], window), [
		{covering: Option.some(Activity.make(ACTIVITY)), target: STARTER}
	])
})

it('ends only running activities whose day is gone, or handed over to a second one', () => {
	const removed = Activity.make({
		...ACTIVITY,
		channel: ChannelId.make('removed'),
		rideId: RideId.make('aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	})
	const second = Activity.make({...ACTIVITY, channel: ChannelId.make('second'), leg: 'arrival'})
	const ended = Activity.make({...ACTIVITY, channel: ChannelId.make('ended'), endedAt: Option.some(DEPARTS)})
	assert.deepStrictEqual(
		Array.map(
			expiredActivities([Activity.make(ACTIVITY), removed, second, ended], [[RIDE]], DEPARTS),
			Struct.get('channel')
		),
		['current', 'removed']
	)
})

it('leaves the Island to the next day once a cancelled ride said so and gave way', () => {
	const cancelled = Ride.make({...RIDE, reservation: CANCELLED})
	const replacement = Ride.make({...RIDE, id: RideId.make('aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f')})
	const said = Activity.make({
		...ACTIVITY,
		props: Option.map(ACTIVITY.props, props => ActivityProps.make(Struct.assign(props, {phase: 'cancelled' as const})))
	})
	const over = DateTime.addDuration(DEPARTS, Duration.days(1))
	const handed = Activity.make({...ACTIVITY, endedAt: Option.some(DEPARTS)})
	assert.deepStrictEqual(
		[
			leavesIsland([cancelled], [cancelled], DEPARTS, [said]),
			leavesIsland([cancelled], [cancelled, replacement], DEPARTS, [Activity.make(ACTIVITY)]),
			leavesIsland([cancelled], [cancelled, replacement], DEPARTS, [handed, said]),
			leavesIsland([cancelled], [cancelled], over, [said]),
			leavesIsland([RIDE], [RIDE], over, [Activity.make(ACTIVITY)])
		],
		[false, false, true, true, false]
	)
})

it('tells a cancelled flight only that it is cancelled, never its gate or boarding', () => {
	const now = DateTime.subtractDuration(DEPARTS, Duration.minutes(30))
	const live = {
		checkedAt: DateTime.toEpochMillis(now),
		departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(DEPARTS, Duration.minutes(30))),
		departureGate: 'A3',
		gateCheckedAt: DateTime.toEpochMillis(now),
		statusCheckedAt: DateTime.toEpochMillis(now)
	}
	const boarding = {...RIDE, boardingAt: Option.some(DateTime.subtractDuration(DEPARTS, Duration.minutes(30)))}
	assert.deepStrictEqual(
		[
			Array.map(
				alertsOf(
					Ride.make({...boarding, live: Option.some(Schema.decodeSync(RideTracking)({...live, state: 'cancelled'}))}),
					now,
					NO_CONTEXT
				),
				Struct.get('category')
			),
			Array.map(
				alertsOf(
					Ride.make({
						...boarding,
						live: Option.some(Schema.decodeSync(RideTracking)({...live, state: 'scheduled'})),
						reservation: CANCELLED
					}),
					now,
					NO_CONTEXT
				),
				Struct.get('category')
			)
		],
		[['cancelled'], []]
	)
})

it('measures a train that left by its arrival against the booked one, told apart from the departure steps', () => {
	const departs = DateTime.makeUnsafe('2026-11-18T08:00:00Z')
	const now = DateTime.addDuration(departs, Duration.minutes(40))
	function airborne(leftLate: number, landsLate: number) {
		return Ride.make({
			...RIDE,
			arrives: DateTime.addDuration(departs, Duration.hours(1)),
			departs,
			live: Option.some(
				Schema.decodeSync(RideTracking)({
					arrivalEstimated: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(60 + landsLate))),
					checkedAt: DateTime.toEpochMillis(now),
					departureActual: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(leftLate))),
					state: 'departed',
					statusCheckedAt: DateTime.toEpochMillis(now)
				})
			),
			mode: 'train'
		})
	}
	assert.deepStrictEqual(
		Array.map([airborne(0, 45), airborne(30, 0), airborne(30, 30)], ride =>
			pipe(
				alertsOf(ride, now, NO_CONTEXT),
				Array.filter(alert => alert.category === 'delay'),
				Array.map(alert => [Option.getOrUndefined(alert.value), alert.title, alert.body])
			)
		),
		[
			[['lands 45', 'BA 553 arrives 45\u00A0min late', 'Now arrives 09:45']],
			[],
			[['lands 30', 'BA 553 arrives 30\u00A0min late', 'Now arrives 09:30']]
		]
	)
	// The departure's 30-minute step told on the ground leaves the landing's own 30-minute step owed.
	assert.isTrue(owes([alertOf('delay', '30')], alertOf('delay', 'lands 30')))
	// Once past the estimated arrival or already arrived, never alert with a past arrival clock.
	const overdue = airborne(0, 30)
	assert.deepStrictEqual(
		Array.filter(
			alertsOf(overdue, DateTime.addDuration(departs, Duration.minutes(95)), NO_CONTEXT),
			alert => alert.category === 'delay'
		),
		[]
	)
	const finished = Ride.make({
		...RIDE,
		arrives: DateTime.addDuration(departs, Duration.hours(1)),
		departs,
		live: Option.some(
			Schema.decodeSync(RideTracking)({
				arrivalActual: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(90))),
				checkedAt: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(90))),
				departureActual: DateTime.toEpochMillis(departs),
				state: 'arrived',
				statusCheckedAt: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(90)))
			})
		),
		mode: 'train'
	})
	assert.deepStrictEqual(
		Array.filter(
			alertsOf(finished, DateTime.addDuration(departs, Duration.minutes(95)), NO_CONTEXT),
			alert => alert.category === 'delay'
		),
		[]
	)
})

// FR 1234 from Bergamo at 10:30 on 24 November (09:30 UTC), and the trip to Bergamo saved as two hours.
const RYANAIR = Struct.pick(
	Ride.make({
		airline: 'Ryanair',
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe('2026-11-24T11:35:00Z'),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe('2026-11-24T09:30:00Z'),
		from: Schema.decodeSync(Place)({city: 'Bergamo', code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'}),
		id: RideId.make('3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'),
		live: Option.none(),
		mode: 'flight',
		number: '1234',
		reservation: Reservation.make({
			boardingPass: false,
			confirmation: Option.some('ABC123'),
			seat: Option.some('14C'),
			status: 'confirmed'
		}),
		to: Schema.decodeSync(Place)({city: 'London', code: 'STN', name: 'Stansted', timeZone: 'Europe/London'})
	}),
	Struct.keys(Ride.fields)
)
function alertAt(ride: Ride, now: DateTime.Utc, context: AlertContext, category: AlertCategory) {
	return Array.findFirst(alertsOf(ride, now, context), alert => alert.category === category)
}

// Whether the alert of a category is due that long before the booked departure.
function dueAt(ride: Ride, before: Duration.Duration, category: AlertCategory) {
	return Option.isSome(alertAt(ride, DateTime.subtractDuration(ride.departs, before), NO_CONTEXT, category))
}

function liveFor(ride: typeof RYANAIR, live: Partial<typeof RideTracking.Encoded>) {
	const checked = live.checkedAt ?? DateTime.toEpochMillis(DateTime.subtractDuration(ride.departs, Duration.hours(2)))
	return Ride.make({
		...ride,
		live: Option.some(
			Schema.decodeSync(RideTracking)({
				checkedAt: checked,
				...(Predicate.isNotUndefined(live.departureGate) && {gateCheckedAt: checked}),
				state: 'scheduled',
				statusCheckedAt: checked,
				...live
			})
		)
	})
}

// FR 1234 on its own times, as a flight or a train, estimated that many minutes late and read that long before the booked departure.
function delayAfter(minutes: number, leg: {readonly before: Duration.Duration; readonly mode: Ride['mode']}) {
	return Option.map(
		alertAt(
			liveFor(
				{...RYANAIR, mode: leg.mode},
				{departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(RYANAIR.departs, Duration.minutes(minutes)))}
			),
			DateTime.subtractDuration(RYANAIR.departs, leg.before),
			NO_CONTEXT,
			'delay'
		),
		alert => [Option.getOrUndefined(alert.value), alert.title, alert.body]
	)
}

it('tells the delay of any leg in five-minute steps of whole minutes, from three hours before it leaves', () => {
	const soon = {before: Duration.hours(2), mode: 'train'} as const
	assert.deepStrictEqual(
		[
			delayAfter(4, soon),
			delayAfter(4.5, soon),
			delayAfter(5, soon),
			delayAfter(9 + 59 / 60, soon),
			delayAfter(10, soon),
			delayAfter(23, {before: Duration.hours(2), mode: 'flight'}),
			delayAfter(23, {before: Duration.hours(2), mode: 'bus'}),
			delayAfter(23, {before: Duration.hours(4), mode: 'flight'})
		],
		[
			Option.none(),
			Option.none(),
			Option.some(['5', 'FR 1234 is 5\u00A0min late', 'Now departs 10:35']),
			Option.some(['5', 'FR 1234 is 9\u00A0min late', 'Now departs 10:39']),
			Option.some(['10', 'FR 1234 is 10\u00A0min late', 'Now departs 10:40']),
			Option.some(['20', 'FR 1234 is 23\u00A0min late', 'Now departs 10:53']),
			Option.some(['20', 'FR 1234 is 23\u00A0min late', 'Now departs 10:53']),
			Option.none()
		]
	)
})

it('warns of a change between flights only under half an hour, with what it was booked as', () => {
	// FR 206 leaves Stansted at 12:20, 45 minutes after FR 1234 is booked to land at 11:35.
	const onward = Ride.make({
		...RYANAIR,
		arrives: DateTime.makeUnsafe('2026-11-24T13:40:00Z'),
		departs: DateTime.makeUnsafe('2026-11-24T12:20:00Z'),
		from: RYANAIR.to,
		id: RideId.make('4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a'),
		number: '206',
		to: Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})
	})
	assert.deepStrictEqual(
		Array.map(['2026-11-24T11:35:00Z', '2026-11-24T11:45:00Z', '2026-11-24T11:55:00Z'], lands => {
			const feeder = liveFor(RYANAIR, {arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe(lands))})
			const now = DateTime.makeUnsafe('2026-11-24T10:00:00Z')
			return [
				Struct.pick(Option.getOrThrow(dayTimeline([feeder, onward], now, {}).legs[0].onward), [
					'status',
					'text',
					'was'
				]),
				Option.map(alertAt(onward, now, {rides: [feeder, onward]}, 'connection'), alert => [
					Option.getOrUndefined(alert.value),
					alert.title,
					alert.body
				])
			]
		}),
		[
			[{status: 'ok', text: '45\u00A0min to change', was: Option.none()}, Option.none()],
			[{status: 'ok', text: '35\u00A0min to change', was: Option.none()}, Option.none()],
			[
				{status: 'tight', text: '25\u00A0min to change', was: Option.some('was 45\u00A0min')},
				Option.some(['15', '25\u00A0min to change for FR 206', 'FR 1234 lands 11:55 · FR 206 departs 12:20'])
			]
		]
	)
})

it('warns of a tight connection, but not from a diverted or cancelled flight', () => {
	// FR 1234 lands at Stansted at 11:35; FR 206 leaves Stansted at 13:00.
	const onward = Ride.make({
		...RYANAIR,
		arrives: DateTime.makeUnsafe('2026-11-24T14:20:00Z'),
		boardingAt: Option.some(DateTime.makeUnsafe('2026-11-24T12:30:00Z')),
		departs: DateTime.makeUnsafe('2026-11-24T13:00:00Z'),
		from: RYANAIR.to,
		id: RideId.make('4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a'),
		number: '206',
		to: Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})
	})
	const airborne = liveFor(RYANAIR, {
		arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T12:40:00Z')),
		state: 'airborne'
	})
	const diverted = liveFor(RYANAIR, {
		arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T12:40:00Z')),
		state: 'diverted'
	})
	function categories(feeder: Ride, at: string) {
		return Array.map(alertsOf(onward, DateTime.makeUnsafe(at), {rides: [feeder, onward]}), Struct.get('category'))
	}
	assert.deepStrictEqual(
		[
			Option.flatMap(stepIn(onward, [airborne, onward], DateTime.makeUnsafe('2026-11-24T11:05:00Z')), step =>
				Option.map(step.incoming, Struct.get('feeder'))
			),
			categories(airborne, '2026-11-23T21:00:00Z'),
			categories(airborne, '2026-11-24T11:05:00Z'),
			categories(diverted, '2026-11-24T11:05:00Z'),
			categories(Ride.make({...RYANAIR, reservation: CANCELLED}), '2026-11-24T11:05:00Z')
		],
		[Option.some(airborne), ['connection'], ['connection'], [], []]
	)
	// Neither a landed flight nor one at the gate fires a tight-change warning after landing.
	for (const state of ['landed', 'arrived'] as const) {
		const finished = liveFor(RYANAIR, {
			arrivalActual: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T12:40:00Z')),
			checkedAt: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T12:40:00Z')),
			state
		})
		assert.deepStrictEqual(categories(finished, '2026-11-24T12:41:00Z'), ['boarding'])
	}
})

it('calls boarding ten minutes before the pass says, moved by the delay, and again when the delay crosses a step', () => {
	const late = liveFor(
		{...RYANAIR, boardingAt: Option.some(DateTime.subtractDuration(RYANAIR.departs, Duration.minutes(30)))},
		{
			checkedAt: DateTime.toEpochMillis(DateTime.subtractDuration(RYANAIR.departs, Duration.minutes(36))),
			departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(RYANAIR.departs, Duration.minutes(20)))
		}
	)
	assert.deepStrictEqual(
		[dueAt(late, Duration.minutes(35), 'boarding'), dueAt(late, Duration.minutes(20), 'boarding')],
		[false, true]
	)
	// Called at 09:50 from the pass alone, then FlightAware reports 50 minutes late: the call at 10:40 says the new time and is a new value, which every phone is owed again.
	const pass = {...RYANAIR, boardingAt: Option.some(DateTime.makeUnsafe('2026-11-24T09:00:00Z'))}
	const first = alertAt(Ride.make(pass), DateTime.makeUnsafe('2026-11-24T08:50:00Z'), NO_CONTEXT, 'boarding')
	const moved = alertAt(
		liveFor(pass, {
			checkedAt: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T09:39:00Z')),
			departureEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T10:20:00Z'))
		}),
		DateTime.makeUnsafe('2026-11-24T09:40:00Z'),
		NO_CONTEXT,
		'boarding'
	)
	assert.deepStrictEqual(
		[
			Option.map(first, alert => [alert.title, Option.getOrUndefined(alert.value)]),
			Option.map(moved, alert => [alert.title, Option.getOrUndefined(alert.value)]),
			Option.map(moved, alert => owes([alertOf('boarding', '0')], alert))
		],
		[Option.some(['FR 1234 boards at 10:00', '0']), Option.some(['FR 1234 boards at 10:50', '45']), Option.some(true)]
	)
})

it('keeps boarding tied to the last reported timing and departure state, but drops a stale gate', () => {
	const pass = {...RYANAIR, boardingAt: Option.some(DateTime.makeUnsafe('2026-11-24T09:00:00Z'))}
	const now = DateTime.makeUnsafe('2026-11-24T09:40:00Z')
	const late = {
		departureEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T10:20:00Z')),
		departureGate: 'A3'
	}
	assert.deepStrictEqual(
		Array.map(
			[
				liveFor(pass, {...late, checkedAt: DateTime.toEpochMillis(now)}),
				liveFor(pass, late),
				liveFor(pass, {...late, state: 'departed'})
			],
			ride =>
				Option.map(alertAt(ride, now, NO_CONTEXT, 'boarding'), alert => [
					alert.body,
					alert.title,
					Option.getOrUndefined(alert.value)
				])
		),
		[
			Option.some(['Gate A3', 'FR 1234 boards at 10:50', '45']),
			Option.some(['Check the gate', 'FR 1234 boards at 10:50', '45']),
			Option.none()
		]
	)
})

it('carries one change per update, and keeps the others due', () => {
	const notices = Array.map([alertOf('gate', 'A6'), alertOf('delay', '15')], alert => noticeOf(RIDE.id, alert))
	const first = ridingOf(PHONE, notices, DEPARTS)
	const second = Option.flatMap(first, riding => ridingOf(riding.told, notices, DEPARTS))
	const third = Option.flatMap(second, riding => ridingOf(riding.told, notices, DEPARTS))
	assert.deepStrictEqual(
		Array.map([first, second, third], riding => Option.map(riding, found => found.notice.title)),
		[Option.some('gate A6'), Option.some('delay 15'), Option.none()]
	)
})
