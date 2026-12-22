import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, HashMap, Option, Redacted, Schema, String, Struct, pipe} from 'effect'

import {ApnsToken} from '@deslop/runtime/shared/apns'

import {AlertDelivery, Device, PhoneId, SentAlert} from './contract.ts'
import type {AlertCategory} from './contract.ts'
import {alertsOf} from './policy.ts'
import type {Alert, AlertContext} from './policy.ts'

import {Activity, ActivityProps, ChannelId} from '#activities/contract.ts'
import {
	activityPhones,
	announced,
	expiredActivities,
	resumed,
	holds,
	perDevice,
	ridingAlerts,
	showPlan,
	unannouncedDevices
} from '#activities/policy.ts'
import {feederOf} from '#connections/shared.ts'
import {FlightId, Flight, FlightTracking, Place, Traveller} from '#flights/contract.ts'
import {changeWords} from '#itinerary/shared.ts'

const NO_CONTEXT: AlertContext = {flights: []}

const DEPARTS = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
const FLIGHT = Struct.pick(
	Flight.make({
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.addDuration(DEPARTS, Duration.hours(2.5)),
		boardingAt: Option.none(),
		departs: DEPARTS,
		from: Schema.decodeSync(Place)({code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}),
		id: FlightId.make('7f0c8f8e-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'flight',
		number: '553',
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'}),
		travellers: []
	}),
	Struct.keys(Flight.fields)
)
// Everyone booked on the flight cancelled their reservation.
const CANCELLED = [
	Traveller.make({
		boardingGroup: Option.none(),
		boardingPass: false,
		coach: Option.none(),
		confirmation: Option.some('ABC123'),
		name: Option.none(),
		seat: Option.none(),
		status: 'cancelled' as const,
		ticket: Option.none()
	})
]
const STARTER = {
	bundle: 'xyz.mp281x.trips' as const,
	kind: 'start' as const,
	phone: PhoneId.make('phone-a'),
	token: Redacted.make(ApnsToken.make(String.repeat('a', 32)))
}
const ACTIVITY = {
	abandonedUpdate: Option.none<string>(),
	bundle: 'xyz.mp281x.trips' as const,
	channel: ChannelId.make('current'),
	endedAt: Option.none<DateTime.Utc>(),
	flightId: FLIGHT.id,
	leg: 'departure' as const,
	phone: PhoneId.make('phone-a'),
	props: ActivityProps.make({
		delay: Duration.zero,
		done: {glyph: 'airplane.arrival', verb: 'Landed'},
		freshUntil: Option.none(),
		legs: [],
		phase: 'gate'
	}),
	startedAt: DEPARTS
}

function sentAlert(category: AlertCategory, value: string) {
	return SentAlert.make({
		category,
		disposition: 'accepted',
		flightId: FLIGHT.id,
		sentAt: DEPARTS,
		value: Option.some(value)
	})
}

it('retries the other phone without resending an accepted alert, including an older delay step', () => {
	const first = Device.make({...STARTER, kind: 'alert'})
	const second = Device.make({...STARTER, kind: 'alert', token: Redacted.make(ApnsToken.make(String.repeat('b', 32)))})
	const alert = {body: '', category: 'delay' as const, title: '', value: Option.some('15')}
	const accepted = AlertDelivery.make({
		category: 'delay',
		disposition: 'accepted',
		flightId: FLIGHT.id,
		sentAt: DEPARTS,
		token: first.token,
		value: Option.some('15')
	})
	assert.deepStrictEqual(unannouncedDevices([first, second], [accepted], alert), [second])
	assert.deepStrictEqual(unannouncedDevices([first], [accepted], alert), [])
	assert.deepStrictEqual(unannouncedDevices([], [], alert), [])
	assert.deepStrictEqual(
		unannouncedDevices(
			[first, second],
			[
				accepted,
				AlertDelivery.make({
					...Struct.pick(accepted, Struct.keys(AlertDelivery.fields)),
					sentAt: DateTime.addDuration(DEPARTS, Duration.minutes(1)),
					value: Option.some('30')
				})
			],
			alert
		),
		[second]
	)
})

it('starts no activity again for a window whose activity ended', () => {
	assert.deepStrictEqual(
		showPlan(
			[Device.make(STARTER)],
			[Activity.make({...ACTIVITY, endedAt: Option.some(DateTime.addDuration(DEPARTS, Duration.minutes(5)))})],
			[Flight.make(FLIGHT)],
			{end: DateTime.addDuration(DEPARTS, Duration.hours(1)), leg: 'departure', start: DEPARTS}
		),
		[]
	)
})

it('launches on the remaining phone instead of refreshing the revoked phone from the round snapshot', () => {
	const remaining = Device.make({...STARTER, phone: PhoneId.make('phone-b')})
	const window = {end: DateTime.addDuration(DEPARTS, Duration.hours(1)), leg: 'departure' as const, start: DEPARTS}
	assert.deepStrictEqual(
		Array.map(showPlan([remaining], [Activity.make(ACTIVITY)], [Flight.make(FLIGHT)], window), action => [
			action._tag,
			action.target.phone
		]),
		[['launch', remaining.phone]]
	)
})

it('announces a platform change and a twenty-minute delay of a train once each', () => {
	const alerts = alertsOf(
		Flight.make({
			...FLIGHT,
			live: Option.some(
				Schema.decodeSync(FlightTracking)({
					checkedAt: DateTime.toEpochMillis(DateTime.subtractDuration(DEPARTS, Duration.hours(1))),
					departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(DEPARTS, Duration.minutes(20))),
					departureGate: 'B12',
					previousGate: 'A3',
					state: 'scheduled'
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
		Array.map(alerts, alert => announced([sentAlert('gate', 'B12'), sentAlert('delay', '20')], alert)),
		[true, true]
	)
})

it('reannounces a gate returning to an earlier value but remembers every delay step', () => {
	const gate = {body: '', category: 'gate' as const, title: '', value: Option.some('B12')}
	const delay = {body: '', category: 'delay' as const, title: '', value: Option.some('15')}
	assert.isFalse(announced([sentAlert('gate', 'B12'), sentAlert('gate', 'A3')], gate))
	assert.isTrue(announced([sentAlert('gate', 'A3'), sentAlert('gate', 'B12')], gate))
	assert.isTrue(announced([sentAlert('delay', '15'), sentAlert('delay', '30')], delay))
	assert.isFalse(announced([sentAlert('delay', '30')], delay))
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
				[Device.make(STARTER), Device.make({...STARTER, bundle: 'xyz.mp281x.trips.dev'})],
				[Activity.make(ACTIVITY), ended],
				[FLIGHT],
				window
			),
			action => [action._tag, action.target.bundle]
		),
		[['refresh', 'xyz.mp281x.trips']]
	)
	assert.deepStrictEqual(Array.map(showPlan([Device.make(STARTER)], [], [FLIGHT], window), Struct.get('_tag')), [
		'launch'
	])
	const cancelled = Flight.make({...FLIGHT, travellers: CANCELLED})
	assert.deepStrictEqual(showPlan([Device.make(STARTER)], [], [cancelled], window), [])
	assert.deepStrictEqual(
		Array.map(showPlan([Device.make(STARTER)], [Activity.make(ACTIVITY)], [cancelled], window), Struct.get('_tag')),
		['refresh']
	)
})

it('starts a day afresh once a flight of it came back after its activity ended, never one ended since', () => {
	const other = Flight.make({...FLIGHT, id: FlightId.make('aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f')})
	const ended = Activity.make({...ACTIVITY, endedAt: Option.some(DEPARTS)})
	function kept(at: DateTime.Utc) {
		return resumed([ended], [[FLIGHT, other]], HashMap.make([other.id, at])).length
	}
	assert.deepStrictEqual([kept(DateTime.add(DEPARTS, {seconds: 5})), kept(DEPARTS)], [0, 1])
})

it('ends only running activities whose day or window is gone', () => {
	const removed = Activity.make({
		...ACTIVITY,
		channel: ChannelId.make('removed'),
		flightId: FlightId.make('aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	})
	const wrongLeg = Activity.make({...ACTIVITY, channel: ChannelId.make('wrong-leg'), leg: 'arrival'})
	const ended = Activity.make({...ACTIVITY, channel: ChannelId.make('ended'), endedAt: Option.some(DEPARTS)})
	assert.deepStrictEqual(
		Array.map(
			expiredActivities([Activity.make(ACTIVITY), removed, wrongLeg, ended], [[FLIGHT]], DEPARTS),
			Struct.get('channel')
		),
		['removed', 'wrong-leg']
	)
})

it('tells a cancelled flight only that it is cancelled, never its gate or boarding', () => {
	const now = DateTime.subtractDuration(DEPARTS, Duration.minutes(30))
	const live = {
		checkedAt: DateTime.toEpochMillis(now),
		departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(DEPARTS, Duration.minutes(30))),
		departureGate: 'A3'
	}
	const boarding = {...FLIGHT, boardingAt: Option.some(DateTime.subtractDuration(DEPARTS, Duration.minutes(30)))}
	assert.deepStrictEqual(
		[
			Array.map(
				alertsOf(
					Flight.make({
						...boarding,
						live: Option.some(Schema.decodeSync(FlightTracking)({...live, state: 'cancelled'}))
					}),
					now,
					NO_CONTEXT
				),
				Struct.get('category')
			),
			Array.map(
				alertsOf(
					Flight.make({
						...boarding,
						live: Option.some(Schema.decodeSync(FlightTracking)({...live, state: 'scheduled'})),
						travellers: CANCELLED
					}),
					now,
					NO_CONTEXT
				),
				Struct.get('category')
			)
		],
		[['cancelled'], ['cancelled']]
	)
})

function gateCheckedAt(checkedAt: DateTime.Utc) {
	return Flight.make({
		...FLIGHT,
		live: Option.some(
			Schema.decodeSync(FlightTracking)({
				checkedAt: DateTime.toEpochMillis(checkedAt),
				departureGate: 'A3',
				state: 'scheduled'
			})
		)
	})
}

it('announces nothing from live data that stopped updating', () => {
	const now = DateTime.subtractDuration(DEPARTS, Duration.minutes(30))
	assert.deepStrictEqual(
		[
			Array.map(alertsOf(gateCheckedAt(now), now, NO_CONTEXT), Struct.get('category')),
			Array.map(
				alertsOf(gateCheckedAt(DateTime.subtractDuration(now, Duration.hours(1))), now, NO_CONTEXT),
				Struct.get('category')
			)
		],
		[['gate'], []]
	)
})

it('words a train delay by whether it has left', () => {
	const departs = DateTime.makeUnsafe('2026-11-18T08:00:00Z')
	const now = DateTime.addDuration(departs, Duration.minutes(25))

	assert.deepStrictEqual(
		Array.map(['scheduled', 'departed'] as const, state =>
			pipe(
				alertsOf(
					Flight.make({
						...FLIGHT,
						arrives: DateTime.addDuration(departs, Duration.hours(1)),
						departs,
						live: Option.some(
							Schema.decodeSync(FlightTracking)({
								arrivalEstimated: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(90))),
								checkedAt: DateTime.toEpochMillis(now),
								departureEstimated: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(30))),
								state
							})
						),
						mode: 'train'
					}),
					now,
					NO_CONTEXT
				),
				Array.filter(alert => alert.category === 'delay'),
				Array.map(Struct.get('body'))
			)
		),
		[['Now departs 09:30'], ['Now arrives 09:30']]
	)
})

it('measures a train that left by its arrival against the booked one, told apart from the departure steps', () => {
	const departs = DateTime.makeUnsafe('2026-11-18T08:00:00Z')
	const now = DateTime.addDuration(departs, Duration.minutes(40))
	function airborne(leftLate: number, landsLate: number) {
		return Flight.make({
			...FLIGHT,
			arrives: DateTime.addDuration(departs, Duration.hours(1)),
			departs,
			live: Option.some(
				Schema.decodeSync(FlightTracking)({
					arrivalEstimated: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(60 + landsLate))),
					checkedAt: DateTime.toEpochMillis(now),
					departureActual: DateTime.toEpochMillis(DateTime.addDuration(departs, Duration.minutes(leftLate))),
					state: 'departed'
				})
			),
			mode: 'train'
		})
	}
	assert.deepStrictEqual(
		Array.map([airborne(0, 45), airborne(30, 0), airborne(30, 30)], flight =>
			pipe(
				alertsOf(flight, now, NO_CONTEXT),
				Array.filter(alert => alert.category === 'delay'),
				Array.map(alert => [Option.getOrUndefined(alert.value), alert.title, alert.body])
			)
		),
		[
			[['lands 45', 'BA 553 arrives 45\u00a0min late', 'Now arrives 09:45']],
			[],
			[['lands 30', 'BA 553 arrives 30\u00a0min late', 'Now arrives 09:30']]
		]
	)
	// The departure's 30-minute step told on the ground leaves the landing's own 30-minute step owed.
	assert.isFalse(
		announced([sentAlert('delay', '30')], {body: '', category: 'delay', title: '', value: Option.some('lands 30')})
	)
})

function delivery(token: Device['token'], value: string, minutes: number) {
	return AlertDelivery.make({
		category: 'gate',
		disposition: 'accepted',
		flightId: FLIGHT.id,
		sentAt: DateTime.addDuration(DEPARTS, Duration.minutes(minutes)),
		token,
		value: Option.some(value)
	})
}

it('reconciles a gate per phone but a delay once per flight', () => {
	assert.deepStrictEqual(
		[
			perDevice({body: '', category: 'gate', title: '', value: Option.some('A')}),
			perDevice({body: '', category: 'delay', title: '', value: Option.some('15')}),
			perDevice({body: '', category: 'boarding', title: '', value: Option.none()})
		],
		[true, false, false]
	)
	// Both phones had gate A; the gate moved to B, only phone 1 took it, and it went back to A.
	const first = Device.make({...STARTER, kind: 'alert'})
	const second = Device.make({...STARTER, kind: 'alert', token: Redacted.make(ApnsToken.make(String.repeat('b', 32)))})
	assert.deepStrictEqual(
		unannouncedDevices(
			[first, second],
			[delivery(first.token, 'A', 0), delivery(second.token, 'A', 0), delivery(first.token, 'B', 1)],
			{body: '', category: 'gate', title: '', value: Option.some('A')}
		),
		[first]
	)
})

// FR 1234 from Bergamo at 10:30 on 24 November (09:30 UTC), with Matteo and Anna on it, and the trip to Bergamo saved as two hours.
const RYANAIR = Struct.pick(
	Flight.make({
		airline: 'Ryanair',
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe('2026-11-24T11:35:00Z'),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe('2026-11-24T09:30:00Z'),
		from: Schema.decodeSync(Place)({city: 'Bergamo', code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'}),
		id: FlightId.make('3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'),
		live: Option.none(),
		mode: 'flight',
		number: '1234',
		to: Schema.decodeSync(Place)({city: 'London', code: 'STN', name: 'Stansted', timeZone: 'Europe/London'}),
		travellers: [
			Traveller.make({
				boardingGroup: Option.none(),
				boardingPass: false,
				coach: Option.none(),
				confirmation: Option.some('ABC123'),
				name: Option.some('Matteo Rossi'),
				seat: Option.some('14C'),
				status: 'confirmed',
				ticket: Option.none()
			}),
			Traveller.make({
				boardingGroup: Option.none(),
				boardingPass: false,
				coach: Option.none(),
				confirmation: Option.some('ABC123'),
				name: Option.some('Anna Bianchi'),
				seat: Option.none(),
				status: 'confirmed',
				ticket: Option.none()
			})
		]
	}),
	Struct.keys(Flight.fields)
)
function alertAt(flight: Flight, now: DateTime.Utc, context: AlertContext, category: AlertCategory) {
	return Array.findFirst(alertsOf(flight, now, context), alert => alert.category === category)
}

// Whether the alert of a category is due that long before the booked departure.
function dueAt(flight: Flight, before: Duration.Duration, category: AlertCategory) {
	return Option.isSome(alertAt(flight, DateTime.subtractDuration(flight.departs, before), NO_CONTEXT, category))
}

function liveFor(flight: typeof RYANAIR, live: Partial<typeof FlightTracking.Encoded>) {
	return Flight.make({
		...flight,
		live: Option.some(
			Schema.decodeSync(FlightTracking)({
				checkedAt: DateTime.toEpochMillis(DateTime.subtractDuration(flight.departs, Duration.hours(2))),
				state: 'scheduled',
				...live
			})
		)
	})
}

// FR 1234 on its own times, as a flight or a train, estimated that many minutes late and read that long before the booked departure.
function delayAfter(minutes: number, leg: {readonly before: Duration.Duration; readonly mode: Flight['mode']}) {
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
			Option.some(['5', 'FR 1234 is 5\u00a0min late', 'Now departs 10:35']),
			Option.some(['5', 'FR 1234 is 9\u00a0min late', 'Now departs 10:39']),
			Option.some(['10', 'FR 1234 is 10\u00a0min late', 'Now departs 10:40']),
			Option.some(['20', 'FR 1234 is 23\u00a0min late', 'Now departs 10:53']),
			Option.some(['20', 'FR 1234 is 23\u00a0min late', 'Now departs 10:53']),
			Option.none()
		]
	)
})

it('warns of a change between flights only under half an hour', () => {
	// FR 206 leaves Stansted at 13:00, 85 minutes after FR 1234 is booked to land.
	const onward = Flight.make({
		...RYANAIR,
		arrives: DateTime.makeUnsafe('2026-11-24T14:20:00Z'),
		departs: DateTime.makeUnsafe('2026-11-24T13:00:00Z'),
		from: RYANAIR.to,
		id: FlightId.make('4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a'),
		number: '206',
		to: Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})
	})
	assert.deepStrictEqual(
		Array.map(['2026-11-24T11:35:00Z', '2026-11-24T12:25:00Z', '2026-11-24T12:35:00Z'], lands =>
			Option.map(
				alertAt(
					onward,
					DateTime.makeUnsafe('2026-11-24T10:00:00Z'),
					{flights: [liveFor(RYANAIR, {arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe(lands))}), onward]},
					'connection'
				),
				alert => [Option.getOrUndefined(alert.value), alert.title, alert.body]
			)
		),
		[
			Option.none(),
			Option.none(),
			Option.some(['15', '25\u00a0min to change for FR 206', 'FR 1234 lands 12:35 · FR 206 departs 13:00'])
		]
	)
})

it('says what a change between flights was booked as once it shrinks under half an hour', () => {
	// FR 206 leaves Stansted at 12:20, 45 minutes after FR 1234 is booked to land at 11:35.
	const onward = Flight.make({
		...RYANAIR,
		arrives: DateTime.makeUnsafe('2026-11-24T13:40:00Z'),
		departs: DateTime.makeUnsafe('2026-11-24T12:20:00Z'),
		from: RYANAIR.to,
		id: FlightId.make('4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a'),
		number: '206',
		to: Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})
	})
	assert.deepStrictEqual(
		Array.map(['2026-11-24T11:35:00Z', '2026-11-24T11:55:00Z'], lands => {
			const feeder = liveFor(RYANAIR, {arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe(lands))})
			return [
				changeWords(feeder, onward),
				Option.map(
					alertAt(onward, DateTime.makeUnsafe('2026-11-24T10:00:00Z'), {flights: [feeder, onward]}, 'connection'),
					Struct.get('title')
				)
			]
		}),
		[
			[{label: '45\u00a0min to change', tight: false, was: Option.none()}, Option.none()],
			[
				{label: '25\u00a0min to change', tight: true, was: Option.some('was 45\u00a0min')},
				Option.some('25\u00a0min to change for FR 206')
			]
		]
	)
})

it('warns of a tight connection, but not from a diverted or cancelled flight', () => {
	// FR 1234 lands at Stansted at 11:35; FR 206 leaves Stansted at 13:00.
	const onward = Flight.make({
		...RYANAIR,
		arrives: DateTime.makeUnsafe('2026-11-24T14:20:00Z'),
		boardingAt: Option.some(DateTime.makeUnsafe('2026-11-24T12:30:00Z')),
		departs: DateTime.makeUnsafe('2026-11-24T13:00:00Z'),
		from: RYANAIR.to,
		id: FlightId.make('4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a'),
		number: '206',
		to: Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'}),
		travellers: Array.map(RYANAIR.travellers, traveller =>
			Traveller.make(Struct.assign(traveller, {boardingPass: true, coach: Option.none(), seat: Option.some('14C')}))
		)
	})
	const airborne = liveFor(RYANAIR, {
		arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T12:40:00Z')),
		state: 'airborne'
	})
	const diverted = liveFor(RYANAIR, {
		arrivalEstimated: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T12:40:00Z')),
		state: 'diverted'
	})
	function categories(feeder: Flight, at: string) {
		return Array.map(alertsOf(onward, DateTime.makeUnsafe(at), {flights: [feeder, onward]}), Struct.get('category'))
	}
	assert.deepStrictEqual(
		[
			feederOf(onward, [airborne, onward]),
			categories(airborne, '2026-11-23T21:00:00Z'),
			categories(airborne, '2026-11-24T11:05:00Z'),
			categories(diverted, '2026-11-24T11:05:00Z'),
			categories(
				Flight.make({
					...RYANAIR,
					travellers: Array.map(RYANAIR.travellers, traveller =>
						Traveller.make(Struct.assign(traveller, {status: 'cancelled' as const}))
					)
				}),
				'2026-11-24T11:05:00Z'
			)
		],
		[Option.some(airborne), ['connection'], ['connection'], [], []]
	)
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
	const first = alertAt(Flight.make(pass), DateTime.makeUnsafe('2026-11-24T08:50:00Z'), NO_CONTEXT, 'boarding')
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
			Option.map(moved, alert => [perDevice(alert), announced([sentAlert('boarding', '0')], alert)])
		],
		[
			Option.some(['FR 1234 boards at 10:00', '0']),
			Option.some(['FR 1234 boards at 10:50', '45']),
			Option.some([true, false])
		]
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
			flight =>
				Option.map(alertAt(flight, now, NO_CONTEXT, 'boarding'), alert => [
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

it("lets a running activity tell its day's changes only to the iPhone it runs on", () => {
	const phone = Device.make({...STARTER, kind: 'start'})
	const other = Device.make({
		...STARTER,
		kind: 'start',
		phone: PhoneId.make('phone-b'),
		token: Redacted.make(ApnsToken.make(String.repeat('b', 32)))
	})
	const activity = Activity.make(ACTIVITY)
	const gate: Alert = {body: '', category: 'gate', title: '', value: Option.some('A6')}
	const told = AlertDelivery.make({
		category: 'gate',
		disposition: 'accepted',
		flightId: FLIGHT.id,
		sentAt: DEPARTS,
		token: phone.token,
		value: Option.some('A6')
	})
	assert.deepStrictEqual(
		[
			ridingAlerts([gate], [], [], [phone, other], activity),
			ridingAlerts([gate], [], [], [other], activity),
			ridingAlerts([gate], [], [], [phone], Activity.make({...ACTIVITY, bundle: 'xyz.mp281x.trips.dev'})),
			ridingAlerts([gate], [], [told], [phone, other], activity),
			activityPhones([phone, other], activity)
		],
		[[gate], [], [], [], [phone]]
	)
})
