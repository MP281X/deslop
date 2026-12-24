import {assert, it} from '@effect/vitest'

import {Array, DateTime, Function, Option, Schema, String, Struct, pipe} from 'effect'

import {rideCards, tripLines, tripOf} from './screen.ts'

import {itinerary, nextRide} from '#itinerary/screen.ts'
import {lateWords} from '#itinerary/shared.ts'
import {Ride, RideId, RideTracking, Place, Reservation} from '#rides/contract.ts'

function at(time: string, day = 23) {
	return DateTime.makeUnsafe(`2026-11-${day}T${time}:00Z`)
}

const NOW = at('07:00')

const UDINE = Schema.decodeSync(Place)({city: 'Udine', code: 'UD', name: 'Udine', timeZone: 'UTC'})
const MILANO = Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: 'Milano Centrale', timeZone: 'UTC'})

function seated(coach = Option.none<string>(), seat = Option.none<string>()) {
	return Reservation.make({boardingPass: false, coach, seat, status: 'confirmed'})
}

function train(
	id: string,
	options: {
		readonly arrives: DateTime.Utc
		readonly departs: DateTime.Utc
		readonly from?: Place
		readonly live?: RideTracking
		readonly number: string
		readonly reservation?: Reservation
		readonly to?: Place
	}
) {
	return Ride.make({
		airline: 'Trenitalia',
		airlineCode: 'R',
		arrives: options.arrives,
		boardingAt: Option.none(),
		departs: options.departs,
		from: options.from ?? UDINE,
		id: RideId.make(`00000000-0000-4000-8000-${String.padStart(id, 12, '0')}`),
		live: Option.fromUndefinedOr(options.live),
		mode: 'train',
		number: options.number,
		reservation: options.reservation ?? seated(),
		to: options.to ?? MILANO
	})
}

// On board since 06:16, booked into Milano at 10:16 and running a minute late, from platform 6 in coach 8, seat 7B.
const ON_BOARD = train('1', {
	arrives: at('10:16'),
	departs: at('06:16'),
	live: Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('10:17')),
		checkedAt: DateTime.toEpochMillis(NOW),
		departureActual: DateTime.toEpochMillis(at('06:16')),
		departureGate: '6',
		state: 'departed'
	}),
	number: '9713',
	reservation: seated(Option.some('8'), Option.some('7B'))
})

// Sunday's train back, booked in coach 3, seat 12A, not yet reported.
const LATER = train('2', {
	arrives: at('20:40', 25),
	departs: at('17:05', 25),
	from: MILANO,
	number: '9541',
	reservation: seated(Option.some('3'), Option.some('12A')),
	to: UDINE
})

it('says lateness in whole minutes, or on time', () => {
	assert.deepStrictEqual(Array.map([0, -3, 1, 14], lateWords), [
		'On time',
		'On time',
		'1\u00a0min late',
		'14\u00a0min late'
	])
})

// Today's trip with a change: FR 9737 at 22:10, twelve minutes late and moved from platform 7 to 9, then RV 3522 from Verona.
const VERONA = Schema.decodeSync(Place)({city: 'Verona', code: 'VR', name: 'Verona Porta Nuova', timeZone: 'UTC'})
function first(live: Partial<typeof RideTracking.Encoded> = {}) {
	return train('3', {
		arrives: at('23:22'),
		departs: at('22:10'),
		from: MILANO,
		live: Schema.decodeSync(RideTracking)({
			arrivalEstimated: DateTime.toEpochMillis(at('23:34')),
			checkedAt: DateTime.toEpochMillis(at('22:05')),
			departureEstimated: DateTime.toEpochMillis(at('22:22')),
			departureGate: '9',
			previousGate: '7',
			state: 'scheduled',
			...live
		}),
		number: '9737',
		reservation: seated(Option.some('8'), Option.some('7B')),
		to: VERONA
	})
}

function second(state: RideTracking['state'] = 'scheduled') {
	return train('4', {
		arrives: at('01:40', 24),
		departs: at('23:42'),
		from: VERONA,
		live: Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(at('22:05')), state}),
		number: '3522',
		reservation: seated(Option.some('8'), Option.some('7B')),
		to: UDINE
	})
}

function shown(rides: readonly Ride[], now: DateTime.Utc) {
	return tripOf(Option.getOrThrow(itinerary(rides, now).next), now)
}

it('counts nobody on board while a report made since the departure has the train at its platform', () => {
	const waiting = first({checkedAt: DateTime.toEpochMillis(at('22:23'))})
	const now = at('22:24')
	const [ride] = rideCards(itinerary([waiting], now), now)
	assert.deepStrictEqual(
		[ride?.open.figure, ride?.open.words, ride?.post],
		[
			'22:22',
			'check departure',
			Option.some({label: 'platform', seen: false, tone: Option.some('warning' as const), value: '9'})
		]
	)
	assert.strictEqual(shown([waiting], now).lead.value, 'Check departure')
})

it('leads with the time left, then the late departure, the platform it moved to and the seat', () => {
	const trip = shown([first(), second(), LATER], at('22:05'))
	assert.deepStrictEqual([trip.lead.value, trip.lead.note], ['17\u00a0min', 'to Udine, 01:40, 1 change'])
	assert.deepStrictEqual(
		trip.trouble,
		Option.some({text: '12\u00a0min late, platform changed', tone: Option.some('warning' as const)})
	)
	assert.deepStrictEqual(trip.legs[0].departs, {
		tone: Option.some('warning' as const),
		value: '22:22',
		was: Option.some('22:10')
	})
	assert.deepStrictEqual(
		trip.legs[0].post,
		Option.some({
			label: 'Platform',
			seenAt: Option.none(),
			tone: Option.some('warning' as const),
			value: '9',
			was: Option.some('7')
		})
	)
	assert.deepStrictEqual(trip.legs[0].seat, Option.some('7B'))
})

it('says the connection is cancelled in the lead while the first train still runs well', () => {
	const trip = shown([first(), second('cancelled')], at('22:05'))
	assert.deepStrictEqual(
		[trip.lead.value, trip.lead.note, trip.lead.noteTone],
		['17\u00a0min', 'Connection cancelled, R 3522', Option.some('error')]
	)
	assert.deepStrictEqual(trip.legs[1]?.failed, Option.some('Cancelled'))
})

it('counts down to where the train under way ends, and leads with a train that will not run', () => {
	const aboard = shown([ON_BOARD, LATER], NOW)
	assert.deepStrictEqual([aboard.lead.value, aboard.lead.note], ['3\u00a0h\u00a017\u00a0min', 'to Milano, 10:17'])
	const cancelled = shown([first({state: 'cancelled'})], at('22:05'))
	assert.deepStrictEqual(
		[cancelled.lead.value, cancelled.lead.note, cancelled.lead.tone],
		['Cancelled', 'R 9737 to Verona, 22:22', Option.some('error')]
	)
})

it('dims a platform nobody can vouch for and tells when it was seen', () => {
	const trip = shown([first({checkedAt: DateTime.toEpochMillis(at('21:40'))})], at('22:05'))
	assert.deepStrictEqual(
		trip.legs[0].post,
		Option.some({label: 'Platform', seenAt: Option.some('21:40'), tone: Option.none(), value: '9', was: Option.none()})
	)
})

it('counts whole days ahead, and names a travelled trip by its date', () => {
	const ahead = shown([LATER], at('08:00', 22))
	assert.deepStrictEqual([ahead.lead.value, ahead.lead.note], ['3 days', 'to Udine, Wed 25 Nov'])
	const over = shown([LATER], at('08:00', 28))
	assert.deepStrictEqual([over.lead.value, over.lead.note], ['25 Nov', 'Milano to Udine'])
})

const GONE = train('5', {arrives: at('11:00', 20), departs: at('09:00', 20), number: '9701'})

function tiles(rides: readonly Ride[], now: DateTime.Utc) {
	return rideCards(itinerary(rides, now), now)
}

function closed(rides: readonly Ride[], now: DateTime.Utc) {
	return Array.map(tiles(rides, now), ride => [
		ride.closed.figure,
		ride.closed.words,
		Option.getOrElse(ride.closed.note, Function.constant('')),
		Option.getOrElse(ride.closed.tone, Function.constant(''))
	])
}

function open(rides: readonly Ride[], now: DateTime.Utc) {
	return Array.map(tiles(rides, now), ride => [
		ride.open.figure,
		ride.open.words,
		Option.getOrElse(ride.open.line, Function.constant('')),
		Option.getOrElse(ride.open.late, Function.constant(''))
	])
}

it('gives every ride a tile in the order it is travelled: its day and place, or the time to change onto it', () => {
	const now = at('22:05')
	assert.deepStrictEqual(closed([LATER, second(), first(), GONE], now), [
		['20', 'Milano', '', ''],
		['23', 'Verona', 'leaves 22:22', 'warning'],
		['8', 'min to change', '', 'warning'],
		['25', 'Udine', '', '']
	])
	assert.deepStrictEqual(Array.map(tiles([LATER, first(), GONE], now), Struct.get('past')), [true, false, false])
	// Once it left, late and from another platform, only its later arrival is said.
	assert.deepStrictEqual(closed([first()], at('22:41'))[0], ['23', 'Verona', 'arrives 23:34', 'warning'])
	const next = second()
	assert.deepStrictEqual(closed([first(), next], DateTime.add(next.departs, {minutes: 1}))[1]?.[1], 'Udine')
	assert.deepStrictEqual(closed([first(), second('cancelled')], now)[1], ['23', 'Cancelled', '', 'error'])
	// A first train that left too late for the next still says which day and that the rest may not hold.
	const missed = first({arrivalEstimated: DateTime.toEpochMillis(at('23:50'))})
	assert.deepStrictEqual(closed([missed, second()], now)[1], ['23', 'At risk', '', 'error'])
})

it('leads an open ride with the minutes left over where it goes, then with its clock once it is far off, travelled or cancelled', () => {
	const now = at('22:05')
	assert.deepStrictEqual(open([GONE, first(), LATER], now), [
		['09:00', 'Went to Milano, Fri 20 Nov', '', ''],
		['17', 'min to leave', 'To Verona, 22:22 from Milano Centrale', 'Arrives 23:34, not 23:22'],
		['17:05', 'To Udine, Wed 25 Nov', '', '']
	])
	assert.deepStrictEqual(open([first()], at('19:05')), [
		['3\u00a0h\u00a017', 'to leave', 'To Verona, 22:22 from Milano Centrale', 'Arrives 23:34, not 23:22']
	])
	assert.deepStrictEqual(open([ON_BOARD], NOW), [
		['3\u00a0h\u00a017', 'to arrive', 'To Milano', 'Arrives 10:17, not 10:16']
	])
	assert.deepStrictEqual(open([ON_BOARD], at('10:00')), [
		['17', 'min to arrive', 'To Milano', 'Arrives 10:17, not 10:16']
	])
	// A later arrival is said on its own, and beside where a closed ride goes.
	const slow = train('7', {
		arrives: at('19:00', 25),
		departs: at('17:05', 25),
		live: Schema.decodeSync(RideTracking)({
			arrivalEstimated: DateTime.toEpochMillis(at('19:40', 25)),
			checkedAt: DateTime.toEpochMillis(now),
			state: 'scheduled'
		}),
		number: '9'
	})
	assert.deepStrictEqual(open([slow], now)[0]?.[3], 'Arrives 19:40, not 19:00')
	assert.deepStrictEqual(closed([slow], now)[0], ['25', 'Milano', 'arrives 19:40', 'warning'])
	// Later today it still says from where, and within one city it names the station it goes to.
	assert.deepStrictEqual(open([first()], NOW), [
		['22:22', 'To Verona, Mon 23 Nov', 'From Milano Centrale', 'Arrives 23:34, not 23:22']
	])
	const rogoredo = Schema.decodeSync(Place)({city: 'Milano', name: 'Milano Rogoredo', timeZone: 'UTC'})
	assert.deepStrictEqual(
		open([train('6', {arrives: at('08:10'), departs: at('08:00'), from: rogoredo, number: '1'})], NOW),
		[['1\u00a0h\u00a000', 'to leave', 'To Milano Centrale, 08:00 from Milano Rogoredo', '']]
	)
	assert.deepStrictEqual(open([first({state: 'cancelled'})], now), [
		['Cancelled', '22:22, Mon 23 Nov', 'To Verona from Milano Centrale', '']
	])
})

it('says the platform in orange once it changed, and when it was last seen once nobody can vouch for it', () => {
	function post(ride: Ride) {
		return Array.map(tiles([ride], at('22:05')), Struct.get('post'))
	}
	assert.deepStrictEqual(post(first()), [
		Option.some({label: 'platform', seen: false, tone: Option.some('warning' as const), value: '9'})
	])
	assert.deepStrictEqual(post(first({checkedAt: DateTime.toEpochMillis(at('21:40'))})), [
		Option.some({label: 'platform at 21:40', seen: true, tone: Option.none(), value: '9'})
	])
})

function leads(rides: readonly Ride[], now: DateTime.Utc) {
	return nextRide(itinerary(rides, now))
}

it('leads with a cancelled ride only until one that runs takes its place', () => {
	const cancelled = first({state: 'cancelled'})
	const replacement = train('5', {arrives: at('23:59'), departs: at('22:40'), from: MILANO, number: '9739', to: VERONA})
	assert.deepStrictEqual(leads([cancelled, LATER], at('22:05')), Option.some(cancelled.id))
	assert.deepStrictEqual(leads([cancelled, replacement, LATER], at('22:05')), Option.some(replacement.id))
	assert.deepStrictEqual(leads([cancelled, replacement, LATER], at('23:10')), Option.some(replacement.id))
})

it('leads with a flight last heard of in the air long ago only when it is all there is', () => {
	const lost = train('8', {
		arrives: at('09:00'),
		departs: at('07:00'),
		live: Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(at('07:30')), state: 'airborne'}),
		number: '1'
	})
	assert.deepStrictEqual(leads([lost, LATER], at('21:00')), Option.some(LATER.id))
	assert.deepStrictEqual(leads([lost], at('21:00')), Option.some(lost.id))
	assert.deepStrictEqual(itinerary([lost], at('21:00')).next, Option.none())
	// It goes with the trips travelled once another one was travelled since.
	assert.deepStrictEqual(leads([GONE, lost], at('21:00')), Option.some(lost.id))
	const since = train('9', {arrives: at('13:00', 24), departs: at('11:00', 24), number: '2'})
	assert.deepStrictEqual(leads([lost, since], at('21:00', 24)), Option.some(since.id))
	assert.deepStrictEqual(itinerary([lost, since], at('21:00', 24)).ahead, [])
})

function facts(code: string, reservation = seated()) {
	const ride = train('9', {arrives: at('12:00'), departs: at('10:00'), number: '1', reservation})
	return shown([Ride.make({...Struct.pick(ride, Struct.keys(Ride.fields)), airlineCode: code})], NOW).legs[0].places
}

it('says any seat only on a regional train sold without one', () => {
	assert.deepStrictEqual(
		[
			facts('R'),
			facts('RV'),
			facts('FR'),
			facts('R', seated(Option.some('2'))),
			facts('R', seated(Option.none(), Option.some('4A')))
		],
		['Any seat', 'Any seat', '', 'Coach 2', '']
	)
})

function lines(rides: readonly Ride[], now: DateTime.Utc, options: {readonly past?: boolean} = {}) {
	return tripLines(itinerary(rides, now), now, {past: options.past === true})
}

function words(said: Option.Option<{readonly text: string; readonly tone: Option.Option<string>}>) {
	return Option.match(said, {
		onNone: Function.constant(''),
		onSome: found => Array.join([found.text, ...Option.toArray(found.tone)], ', ')
	})
}

it('draws the days to come soonest first and the ones travelled newest first, each with its date but today', () => {
	const now = at('22:05')
	const older = train('6', {arrives: at('11:00', 18), departs: at('09:00', 18), number: '9703'})
	const rides = [LATER, second(), first(), GONE, older]
	function days(options: {readonly past: boolean}) {
		return Array.map(lines(rides, now, options), line => [
			Option.getOrElse(line.date, Function.constant('')),
			...Array.map(line.rides, Struct.get('number'))
		])
	}
	assert.deepStrictEqual(days({past: false}), [
		['', 'R 9737', 'R 3522'],
		['Wed 25 Nov', 'R 9541']
	])
	assert.deepStrictEqual(days({past: true}), [
		['Fri 20 Nov', 'R 9701'],
		['Wed 18 Nov', 'R 9703']
	])
	assert.deepStrictEqual(lines([GONE], now), [])
	// Travelled today, it has no time left to say so by.
	assert.deepStrictEqual(Array.map(lines([ON_BOARD], at('12:00'), {past: true}), Struct.get('date')), [
		Option.some('Mon 23 Nov')
	])
	// Travelled or not, one that did not run still says so.
	const dropped = train('6', {
		arrives: at('11:00', 18),
		departs: at('09:00', 18),
		live: Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(at('08:00', 18)), state: 'cancelled'}),
		number: '9703'
	})
	assert.strictEqual(words(lines([dropped], now, {past: true})[0]?.rides[0]?.left ?? Option.none()), 'Cancelled, error')
})

function timesLeft(rides: readonly Ride[], now: DateTime.Utc) {
	return pipe(
		lines(rides, now),
		Array.flatMap(Struct.get('rides')),
		Array.map(ride => words(ride.left))
	)
}

it('counts the time left to leave, then to arrive, and in days once it is far off', () => {
	assert.deepStrictEqual(timesLeft([first(), LATER], at('22:05')), ['17\u00a0min, error', '2 days'])
	assert.deepStrictEqual(timesLeft([LATER], at('17:00', 24)), ['Tomorrow'])
	assert.deepStrictEqual(timesLeft([LATER], at('02:00', 25)), ['15\u00a0h\u00a005\u00a0min'])
	assert.deepStrictEqual(timesLeft([LATER], at('16:00', 25)), ['1\u00a0h\u00a005\u00a0min, healthy'])
	assert.deepStrictEqual(timesLeft([LATER], at('16:55', 25)), ['10\u00a0min, warning'])
	assert.deepStrictEqual(timesLeft([ON_BOARD], NOW), ['3\u00a0h\u00a017\u00a0min, healthy'])
	assert.deepStrictEqual(timesLeft([first({state: 'diverted'})], at('22:05')), ['Diverted, error'])
})

it('says the change onto the next ride, where it is boarded, and what tells two bookings of one service apart', () => {
	const [today] = lines([first(), second()], at('22:05'))
	assert.deepStrictEqual(
		Array.map(today?.rides ?? [], ride => [words(ride.change), words(ride.note)]),
		[
			['8\u00a0min to change, warning', 'Platform 9, warning'],
			['', '']
		]
	)
	assert.deepStrictEqual(today?.rides[0]?.to, {name: 'Verona Porta Nuova', time: '23:34', was: Option.some('23:22')})
	const twins = Array.map(['12A', '14C'], (seat, index) =>
		train(`${20 + index}`, {
			arrives: at('20:40', 25),
			departs: at('17:05', 25),
			number: '553',
			reservation: seated(Option.none(), Option.some(seat))
		})
	)
	assert.deepStrictEqual(
		Array.flatMap(lines(twins, at('22:05')), line => Array.map(line.rides, ride => words(ride.note))),
		['Seat 12A', 'Seat 14C']
	)
})

function elsewhere(name: string) {
	const from = Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name, timeZone: 'UTC'})
	return Array.map(
		lines(
			[
				train('30', {arrives: at('09:00'), departs: at('08:00'), number: '9701'}),
				train('31', {arrives: at('11:00'), departs: at('09:30'), from, number: '9703', to: UDINE})
			],
			NOW
		)[0]?.rides ?? [],
		Struct.get('elsewhere')
	)
}

it('leaves from another station only when it is one, however a booking writes its name', () => {
	assert.deepStrictEqual(elsewhere('MILANO CENTRALE'), [false, false])
	assert.deepStrictEqual(elsewhere('Milano Porta Garibaldi'), [false, true])
})

function factsOf(rides: readonly Ride[], now: DateTime.Utc) {
	return Array.map(lines(rides, now)[0]?.rides[0]?.facts ?? [], fact => `${fact.label} ${fact.value}`)
}

it('keeps the place of a platform not posted yet, and drops it once on board', () => {
	assert.deepStrictEqual(factsOf([LATER], at('16:00', 25)), ['Platform –', 'Coach 3', 'Seat 12A'])
	assert.deepStrictEqual(factsOf([LATER], at('16:00', 24)), ['Coach 3', 'Seat 12A'])
	// A flight says when it boards, which is before the time left runs out.
	const flight = Ride.make({
		...Struct.pick(LATER, Struct.keys(Ride.fields)),
		boardingAt: Option.some(at('16:35', 25)),
		mode: 'flight'
	})
	assert.deepStrictEqual(factsOf([flight], at('16:00', 25)), ['Gate –', 'Boards 16:35', 'Coach 3', 'Seat 12A'])
	assert.deepStrictEqual(factsOf([flight], at('17:30', 25)), ['Coach 3', 'Seat 12A'])
	assert.deepStrictEqual(factsOf([ON_BOARD], NOW), ['Coach 8', 'Seat 7B'])
	assert.deepStrictEqual(factsOf([first({checkedAt: DateTime.toEpochMillis(at('21:40'))})], at('22:05')), [
		'Platform at 21:40 9',
		'Coach 8',
		'Seat 7B'
	])
	assert.deepStrictEqual(factsOf([second()], at('22:05')), ['Platform –', 'Coach 8', 'Seat 7B'])
})
