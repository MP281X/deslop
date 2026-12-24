import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, Order, Predicate, Schema, String, Struct, pipe} from 'effect'

import {instantOf, mergeBooking} from './bookings.ts'
import {FlightId, Flight, FlightTracking, Place, Reservation, TripNumber} from './contract.ts'
import {arrivalClockOf, daysBetween, cancelledOf} from './shared.ts'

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
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'})
	}),
	Struct.keys(Flight.fields)
)

it('reads local ticket times in the place zone and explicit offsets as given', () => {
	assert.deepStrictEqual(instantOf('2026-10-28T16:40', Option.some('Europe/Rome')), Option.some(DEPARTS))
	assert.deepStrictEqual(instantOf('2026-10-28T17:40+02:00', Option.some('Europe/London')), Option.some(DEPARTS))
	assert.deepStrictEqual(instantOf('2026-10-28T17:40+02:00', Option.none()), Option.some(DEPARTS))
	assert.deepStrictEqual(instantOf('2026-10-28T15:40Z', Option.none()), Option.some(DEPARTS))
	assert.deepStrictEqual(instantOf('2026-10-28T16:40', Option.none()), Option.none())
})

it('reads no moment from a date or clock the place never shows', () => {
	assert.deepStrictEqual(
		[
			instantOf('2026-02-30T12:00', Option.some('Europe/Rome')),
			instantOf('2026-02-30T12:00+01:00', Option.none()),
			instantOf('2026-03-29T02:30', Option.some('Europe/Rome')),
			instantOf('2026-10-28T25:10', Option.some('Europe/Rome'))
		],
		[Option.none(), Option.none(), Option.none(), Option.none()]
	)
	// The hour repeated as summer time ends names two moments, so it reads as neither; the same clock with its offset names one.
	assert.deepStrictEqual(instantOf('2026-10-25T02:30', Option.some('Europe/Rome')), Option.none())
	assert.deepStrictEqual(
		instantOf('2026-10-25T02:30+01:00', Option.none()),
		Option.some(DateTime.makeUnsafe('2026-10-25T01:30:00Z'))
	)
	assert.deepStrictEqual(
		instantOf('2026-10-25T03:30', Option.some('Europe/Rome')),
		Option.some(DateTime.makeUnsafe('2026-10-25T02:30:00Z'))
	)
})

it('counts calendar days between local dates and marks an arrival on another date', () => {
	assert.deepStrictEqual(
		[
			daysBetween(
				DateTime.makeUnsafe('2026-11-19T14:50:00Z'),
				'Asia/Tokyo',
				DateTime.makeUnsafe('2026-11-19T09:50:00Z'),
				'Pacific/Honolulu'
			),
			daysBetween(
				DateTime.makeUnsafe('2026-11-19T21:30:00Z'),
				'Europe/Rome',
				DateTime.makeUnsafe('2026-11-20T08:00:00Z'),
				'Europe/Rome'
			)
		],
		[-1, 1]
	)
	assert.strictEqual(
		arrivalClockOf(
			Flight.make({
				...FLIGHT,
				arrives: DateTime.makeUnsafe('2026-10-29T06:30:00Z'),
				departs: DateTime.makeUnsafe('2026-10-28T21:00:00Z')
			})
		),
		'06:30 +1'
	)
})

// What a ticket prints under a booking code; a seat printed on a boarding pass is the pass's own.
function booked(confirmation: string, printed: Partial<Reservation> = {}) {
	return Reservation.make({
		boardingPass: false,
		confirmation: Option.some(confirmation),
		seatOnPass: Option.liftPredicate(
			true as const,
			() => printed.boardingPass === true && Option.isSome(printed.seat ?? Option.none())
		),
		status: 'confirmed',
		...printed
	})
}

function pass(confirmation: string, seat: Option.Option<string>) {
	return booked(confirmation, {boardingPass: true, seat})
}

// One ticket for BA 553, or another flight on the same route, read under an id of its own as each shared ticket is.
function ticket(reservation: Reservation, number = '553', departs = DEPARTS) {
	return Flight.make({
		...FLIGHT,
		departs,
		id: FlightId.make(`${String.padEnd(number, 8, '0')}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`),
		number,
		reservation
	})
}

// A BA flight between two airports, its hours from DEPARTS, read under an id of its own.
function leg(reservation: Reservation, number: string, from: string, to: string, hours: number, length = 1.5) {
	return Flight.make({
		...FLIGHT,
		arrives: DateTime.addDuration(DEPARTS, Duration.hours(hours + length)),
		departs: DateTime.addDuration(DEPARTS, Duration.hours(hours)),
		from: Schema.decodeSync(Place)({code: from, name: from, timeZone: 'UTC'}),
		id: FlightId.make(
			`${String.padStart(number, 4, '0')}${String.padStart(`${hours}`, 4, '0')}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`
		),
		number,
		reservation,
		to: Schema.decodeSync(Place)({code: to, name: to, timeZone: 'UTC'})
	})
}

function upsert(current: readonly Flight[], incoming: readonly Flight[]) {
	return mergeBooking(current, incoming).flights
}

// Each flight with its seat, code and whether it reads cancelled.
function seating(flights: readonly Flight[]) {
	return Array.map(flights, flight => [
		flight.number,
		Option.getOrElse(flight.reservation.seat, Function.constant('')),
		Option.getOrElse(flight.reservation.confirmation, Function.constant('')),
		cancelledOf(flight)
	])
}

const NOWHERE = Option.none<string>()

it('merges tickets for the same leg and retains live data only while its schedule matches', () => {
	const tracked = Flight.make({
		...FLIGHT,
		live: Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})),
		reservation: booked('ABC123')
	})
	const again = booked('abc123 ', {seat: Option.some('14A')})
	const [merged, ...rest] = upsert([tracked], [ticket(again)])
	assert.deepStrictEqual(rest, [])
	assert.deepStrictEqual([merged?.id, merged?.reservation, merged?.live], [FLIGHT.id, again, tracked.live])
	assert.deepStrictEqual(
		Array.map(
			upsert([tracked], [ticket(again, '553', DateTime.addDuration(DEPARTS, Duration.hours(3)))]),
			Struct.get('live')
		),
		[Option.none()]
	)
})

it('drops the report of an operator the ticket corrects', () => {
	const italo = Flight.make({
		...FLIGHT,
		airline: 'Italo',
		airlineCode: 'TRAIN',
		live: Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 1, state: 'cancelled'})),
		mode: 'train',
		reservation: booked('ABC123')
	})
	assert.deepStrictEqual(
		Array.map(['Italo', 'Trenitalia'], airline =>
			Array.map(
				upsert([italo], [Flight.make(Struct.assign(italo, {airline, live: Option.none()}))]),
				Struct.get('live')
			)
		),
		[[italo.live], [Option.none()]]
	)
})

it('keeps the seat printed on the pass over the seat in the confirmation, in any order, batch and replay', () => {
	const pdf = ticket(booked('N1', {seat: Option.some('12A')}))
	const seatless = ticket(pass('N1', NOWHERE))
	const reissued = ticket(pass('N1', Option.some('14C')))
	for (const order of [
		[pdf, reissued],
		[reissued, pdf],
		[pdf, seatless, reissued],
		[seatless, reissued, pdf]
	]) {
		for (const batches of [[order], Array.map(order, Array.of)]) {
			const merged = Array.reduce([...batches, ...batches], Array.empty<Flight>(), upsert)
			assert.deepStrictEqual(Array.map(merged, Struct.get('reservation')), [reissued.reservation])
		}
	}
	// A seat on a flight whose pass printed none is the booking's to change.
	const unprinted = Reservation.make(Struct.assign(pdf.reservation, {boardingPass: true}))
	assert.deepStrictEqual(seating(upsert([ticket(unprinted)], [ticket(booked('N1', {seat: Option.some('14C')}))])), [
		['553', '14C', 'N1', false]
	])
})

it('moves the seat with the coach a ticket prints, even when it prints none', () => {
	const [moved] = upsert(
		[ticket(booked('TRAIN', {coach: Option.some('7'), seat: Option.some('9A')}))],
		[ticket(booked('TRAIN', {coach: Option.some('8')}))]
	)
	assert.deepStrictEqual([moved?.reservation.coach, moved?.reservation.seat], [Option.some('8'), Option.none()])
})

it('replaces the reservation with one booked anew for the same flight, and keeps an e-ticket under a new code', () => {
	const anew = booked('TWO')
	assert.deepStrictEqual(
		Array.map(upsert([ticket(pass('ONE', Option.some('3A')))], [ticket(anew)]), Struct.get('reservation')),
		[anew]
	)

	const issued = ticket(booked('OLD', {seat: Option.some('14D'), ticket: Option.some('125-2345678901')}))
	const recoded = booked('NEW42', {ticket: Option.some('1252345678901')})
	assert.deepStrictEqual(seating(upsert([issued], [ticket(recoded)])), [['553', '14D', 'NEW42', false]])
	// A document that prints no code speaks of the one held.
	const uncoded = Reservation.make(Struct.assign(booked('X', {seat: Option.some('9C')}), {confirmation: NOWHERE}))
	assert.deepStrictEqual(seating(upsert([ticket(booked('ONE'))], [ticket(uncoded)])), [['553', '9C', 'ONE', false]])
})

it('cancels the reservation a cancellation names, and changes nothing for any other', () => {
	function cancellation(code: string, printed: Partial<Reservation> = {}) {
		return ticket(booked(code, {...printed, status: 'cancelled'}))
	}
	const held = ticket(pass('ONE', Option.some('3A')))
	const cancelled = mergeBooking([held], [cancellation('ONE')])
	assert.deepStrictEqual(seating(cancelled.flights), [['553', '3A', 'ONE', true]])
	assert.deepStrictEqual([cancelled.cancelled, cancelled.unmatchedCancellations], [[held.id], 0])
	assert.deepStrictEqual(seating(upsert(cancelled.flights, [ticket(booked('ONE'))])), [['553', '3A', 'ONE', false]])

	const other = mergeBooking([held], [cancellation('OTHER')])
	assert.deepStrictEqual([other.flights, other.touched, other.unmatchedCancellations], [[held], [], 1])
	assert.deepStrictEqual(upsert([], [cancellation('ONE')]), [])
	// Nor for the old code of an e-ticket rebooked since.
	const number = {ticket: Option.some('1252345678901')}
	const rebooked = ticket(booked('NEW', number))
	assert.deepStrictEqual(upsert([rebooked], [cancellation('OLD', number)]), [rebooked])
	// Nor for another e-ticket, when the cancellation prints no code.
	const uncoded = {confirmation: NOWHERE, ticket: Option.some('1252222222222')}
	assert.deepStrictEqual(upsert([rebooked], [cancellation('', uncoded)]), [rebooked])
})

it('moves a rebooking to the new service, a flight of its own that lends nothing of the old one but its codes', () => {
	const number = Option.some('1251111111111')
	const held = Flight.make({
		...FLIGHT,
		boardingAt: Option.some(DateTime.subtractDuration(DEPARTS, Duration.minutes(40))),
		live: Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})),
		reservation: booked('TWO', {boardingPass: true, seat: Option.some('11B'), ticket: number})
	})
	const [moved, ...rest] = upsert([held], [ticket(booked('TWO'), '543')])
	assert.deepStrictEqual(rest, [])
	// Its own id keeps the old flight's alerts and Live Activity apart.
	assert.deepStrictEqual(
		[moved?.id, moved?.boardingAt, moved?.live, moved?.reservation],
		[ticket(booked('TWO'), '543').id, Option.none(), Option.none(), booked('TWO', {ticket: number})]
	)
	// Another booking on the route moves nothing, nor does another e-ticket of the same one.
	assert.lengthOf(upsert([held], [ticket(booked('THREE'), '543')]), 2)
	assert.lengthOf(upsert([held], [ticket(booked('TWO', {ticket: Option.some('1252222222222')}), '543')]), 2)
})

it('replaces no other leg of the booking on a pass for one leg', () => {
	// BA 450 on the 21st, its return BA 451 that evening, and BA 450 again on the 22nd.
	const journey = [
		leg(booked('RTN', {seat: Option.some('14A')}), '450', 'LHR', 'EDI', 0),
		leg(booked('RTN'), '451', 'EDI', 'LHR', 5),
		leg(booked('RTN'), '450', 'LHR', 'EDI', 24)
	]
	assert.deepStrictEqual(upsert(journey, Array.take(journey, 1)), journey)
	// Nor the other flight of its route, when the pass prints no e-ticket.
	const pair = [
		ticket(booked('PAIR', {ticket: Option.some('1251111111111')}), '701'),
		ticket(booked('PAIR', {ticket: Option.some('1252222222222')}), '704')
	]
	const reread = ticket(pass('PAIR', NOWHERE), '704')
	const unknown = ticket(booked('PAIR', {status: 'cancelled'}), '705')
	for (const document of [[reread], [reread, unknown]]) {
		assert.deepStrictEqual(Array.map(upsert(pair, document), Struct.get('number')), ['701', '704'])
	}
	// A confirmation of the whole new journey replaces the flights it lacks.
	assert.deepStrictEqual(
		Array.map(
			upsert(journey, [leg(booked('RTN'), '450', 'LHR', 'EDI', 24), leg(booked('RTN'), '451', 'EDI', 'LHR', 30)]),
			flight => [flight.number, flight.departs]
		),
		[
			['450', DateTime.addDuration(DEPARTS, Duration.hours(24))],
			['451', DateTime.addDuration(DEPARTS, Duration.hours(30))]
		]
	)
})

it('keeps every saved flight on passes that print no code, and moves back to a flight cancelled before', () => {
	const bare = Reservation.make({boardingPass: true, seatOnPass: Option.none(), status: 'confirmed'})
	const other = {ticket: Option.some('1252222222222')}
	const days = [
		leg(booked('DAYS'), '701', 'LHR', 'EDI', 0),
		leg(booked('DAYS'), '702', 'EDI', 'LHR', 5),
		leg(booked('DAYS', other), '704', 'LHR', 'EDI', 24)
	]
	const passes = [leg(pass('DAYS', NOWHERE), '701', 'LHR', 'EDI', 0), leg(bare, '702', 'EDI', 'LHR', 5)]
	assert.deepStrictEqual(Array.map(upsert(days, passes), Struct.get('number')), ['701', '702', '704'])

	const back = Array.reduce(
		[
			ticket(booked('BACK', other), '801'),
			ticket(booked('BACK', {...other, status: 'cancelled'}), '801'),
			ticket(booked('BACK', other), '701'),
			ticket(booked('BACK', other), '801')
		],
		Array.empty<Flight>(),
		(flights, document) => [...upsert(flights, [document])]
	)
	assert.deepStrictEqual(seating(back), [['801', '', 'BACK', false]])
})

it('a revised confirmation takes the flight it lacks, also after the new one’s pass', () => {
	const number = {ticket: Option.some('1251111111111')}
	const trip = [
		leg(booked('TRIP', number), '701', 'LHR', 'EDI', 0),
		leg(booked('TRIP', number), '705', 'EDI', 'LHR', 24)
	]
	const revised = [leg(booked('TRIP', number), '801', 'LHR', 'EDI', 3), ...Array.drop(trip, 1)]
	const boarding = [leg(pass('TRIP', NOWHERE), '801', 'LHR', 'EDI', 3)]
	for (const order of [
		[boarding, revised],
		[revised, boarding]
	]) {
		const saved = Array.reduce(order, trip, (flights, document) => [...upsert(flights, document)])
		assert.deepStrictEqual(pipe(saved, Array.map(Struct.get('number')), Array.sort(Order.String)), ['705', '801'])
	}
})

it('replaces the old flight whether the new one’s confirmation or its bare pass comes first', () => {
	const number = {ticket: Option.some('1251111111111')}
	const old = ticket(booked('MOVED', number), '701')
	const bare = ticket(Reservation.make({boardingPass: true, seatOnPass: Option.none(), status: 'confirmed'}), '801')
	const confirmed = ticket(booked('MOVED', number), '801')
	for (const order of [
		[bare, confirmed],
		[confirmed, bare]
	]) {
		const saved = pipe(
			order,
			Array.map(Array.of),
			Array.reduce([old], (flights, document) => [...upsert(flights, document)])
		)
		assert.deepStrictEqual(Array.map(saved, Struct.get('number')), ['801'])
	}
})

it('moves an e-ticket onto a flight sharing either airport, unless one leads into the other', () => {
	const number = {ticket: Option.some('1251111111111')}
	const stansted = [leg(booked('FR1', {...number, seat: Option.some('3A')}), '1234', 'BGY', 'STN', 0, 2)]
	assert.deepStrictEqual(seating(upsert(stansted, [leg(booked('FR1', number), '8810', 'STN', 'CDG', 1)])), [
		['8810', '', 'FR1', false]
	])
	// Without its number the two stay legs of one journey, as does one leaving after it lands.
	assert.lengthOf(upsert(stansted, [leg(booked('FR1'), '8810', 'STN', 'CDG', 1)]), 2)
	assert.lengthOf(upsert(stansted, [leg(booked('FR1', number), '8810', 'STN', 'CDG', 3)]), 2)
	// A first leg rebooked to the next day leaves the connection it no longer reaches to its own ticket.
	assert.lengthOf(
		upsert(
			[leg(booked('FR1', number), '206', 'STN', 'DUB', 3)],
			[leg(booked('FR1', number), '777', 'BGY', 'STN', 24, 2)]
		),
		2
	)
})

it('replaces a flight with the rebooked one on its route, whichever leg the itinerary lists first', () => {
	const number = {ticket: Option.some('1252222222222')}
	const saved = [leg(booked('PNR', {...number, seat: Option.some('3A')}), '553', 'LHR', 'FCO', 0, 3)]
	const replacement = leg(booked('PNR'), '557', 'LHR', 'FCO', 4, 3)
	const feeder = leg(booked('PNR', number), '1441', 'EDI', 'LHR', 1, 1)
	const merged = upsert(saved, [replacement, feeder])
	assert.deepStrictEqual(seating(merged), [
		['1441', '', 'PNR', false],
		['557', '', 'PNR', false]
	])
	assert.deepStrictEqual(merged[1]?.reservation.ticket, number.ticket)
	assert.deepStrictEqual(upsert(saved, [feeder, replacement]), merged)
})

it('keeps every segment of one ticket, even two on one route', () => {
	const multi = [
		ticket(booked('MULTI'), '901', DateTime.makeUnsafe('2026-12-03T09:00:00Z')),
		ticket(booked('MULTI'), '902', DateTime.makeUnsafe('2026-12-07T09:00:00Z'))
	]
	const saved = upsert([], multi)
	assert.deepStrictEqual(Array.map(saved, Struct.get('number')), ['901', '902'])
	assert.deepStrictEqual(upsert(saved, multi), saved)
	// A pass for one of them, days from the other, replaces neither.
	const later = ticket(pass('MULTI', Option.some('2C')), '902', DateTime.makeUnsafe('2026-12-07T09:00:00Z'))
	assert.deepStrictEqual(Array.map(upsert(saved, [later]), Struct.get('number')), ['901', '902'])
})

it('keeps one flight number on two local dates as two services, however close in hours', () => {
	// 21:00 on 1 December and 16:00 on 2 December in Rome, nineteen hours apart.
	const services = [ticket(booked('DAY1'), '801', DateTime.makeUnsafe('2026-12-01T20:00:00Z'))]
	assert.lengthOf(upsert(services, [ticket(booked('DAY2'), '801', DateTime.makeUnsafe('2026-12-02T15:00:00Z'))]), 2)
	// The same evening's ticket, printed with another hour, is still that service.
	assert.lengthOf(upsert(services, [ticket(booked('DAY1'), '801', DateTime.makeUnsafe('2026-12-01T22:30:00Z'))]), 1)
})

it('keeps distinct legs of the same flight number as distinct flights', () => {
	const back = Flight.make({
		...FLIGHT,
		departs: DateTime.addDuration(DEPARTS, Duration.hours(15)),
		from: FLIGHT.to,
		id: FlightId.make('bbbbbbbb-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		reservation: booked('ONE'),
		to: FLIGHT.from
	})
	assert.lengthOf(upsert([ticket(booked('ONE'))], [back]), 2)
})

it('a destination correction keeps the saved leg but not the old route’s report', () => {
	const before = Flight.make({
		...FLIGHT,
		live: Option.some(
			Schema.decodeSync(FlightTracking)({
				checkedAt: DateTime.toEpochMillis(DEPARTS),
				departureGate: 'B12',
				providerId: 'old-route',
				state: 'scheduled'
			})
		),
		reservation: booked('ROUTE')
	})
	const correction = Flight.make({
		...Struct.pick(ticket(booked('ROUTE')), Struct.keys(Flight.fields)),
		to: Schema.decodeSync(Place)({code: 'STN', name: 'Stansted', timeZone: 'Europe/London'})
	})
	assert.deepStrictEqual(
		Array.map(upsert([before], [correction]), saved => [saved.id, saved.to, saved.live]),
		[[before.id, correction.to, Option.none()]]
	)
})

it('joins a flight saved with a leading zero to its pass, and keeps a second saved row of that service whole', () => {
	const seated = ticket(pass('DEMO01', Option.some('12A')))
	const second = Flight.make({...FLIGHT, reservation: booked('DEMO02')})
	assert.deepStrictEqual(seating(upsert([ticket(booked('DEMO01'), '0553'), second], [seated])), [
		['553', '12A', 'DEMO01', false],
		['553', '', 'DEMO02', false]
	])
})

export class BookingLeg extends Schema.Class<BookingLeg, {readonly brand: unique symbol}>('trips/BookingLeg')({
	confirmation: Schema.Literals(['A1', 'B2', 'C3']),
	number: Schema.Literals(['553', '801']),
	offset: Schema.Literals([0, 1, 2]),
	origin: Schema.Literals(['FCO', 'LHR']),
	seat: Schema.Literals(['1A', '2B']),
	status: Schema.Literals(['confirmed', 'cancelled'])
}) {}

export type BookingSide = typeof BookingSide.Type
export const BookingSide = Schema.Literals(['current', 'incoming'])

function flightId(group: BookingSide, index: number) {
	const head = group === 'current' ? '10000000' : '20000000'
	return FlightId.make(`${head}-0000-4000-8000-${String.padStart(`${index}`, 12, '0')}`)
}

function legFlight(bookingLeg: BookingLeg, id: FlightId) {
	const from = bookingLeg.origin === 'FCO' ? 'FCO' : 'LHR'
	const to = bookingLeg.origin === 'FCO' ? 'LHR' : 'FCO'
	return Flight.make({
		...Struct.pick(FLIGHT, Struct.keys(Flight.fields)),
		departs: DateTime.addDuration(DEPARTS, Duration.hours(bookingLeg.offset)),
		from: Schema.decodeSync(Place)({
			code: from,
			name: from,
			timeZone: from === 'FCO' ? 'Europe/Rome' : 'Europe/London'
		}),
		id,
		number: bookingLeg.number,
		reservation: booked(bookingLeg.confirmation, {seat: Option.some(bookingLeg.seat), status: bookingLeg.status}),
		to: Schema.decodeSync(Place)({code: to, name: to, timeZone: to === 'FCO' ? 'Europe/Rome' : 'Europe/London'})
	})
}

function byId(flights: readonly Flight[]) {
	return Array.sortWith(flights, Struct.get('id'), Order.String)
}

it.prop(
	'merging the same booking twice changes nothing, and a booking’s segment order changes nothing',
	[Schema.Array(BookingLeg), Schema.Array(BookingLeg)],
	properties => {
		const currentLegs = properties[0]
		const incomingLegs = properties[1]
		// One ticket's segments, each service once; two seats or statuses on one are the document contradicting itself, not a merge order.
		const oneTicket = incomingLegs[0]?.confirmation
		if (
			Predicate.isUndefined(oneTicket) ||
			Array.some(incomingLegs, segment => segment.confirmation !== oneTicket) ||
			Array.dedupe(Array.map(incomingLegs, segment => `${segment.number} ${segment.origin}`)).length !==
				incomingLegs.length
		) {
			return true
		}
		const current = Array.map(currentLegs, (segment, index) => legFlight(segment, flightId('current', index)))
		const incoming = Array.map(incomingLegs, (segment, index) => legFlight(segment, flightId('incoming', index)))
		const once = mergeBooking(current, incoming)
		const twice = mergeBooking(once.flights, incoming)
		assert.deepStrictEqual(byId(twice.flights), byId(once.flights))
		assert.deepStrictEqual(
			Array.sort(Array.dedupe(twice.cancelled), Order.String),
			Array.sort(Array.dedupe(once.cancelled), Order.String)
		)
		assert.strictEqual(twice.unmatchedCancellations, once.unmatchedCancellations)
		const reversed = mergeBooking(current, Array.reverse(incoming))
		assert.deepStrictEqual(byId(reversed.flights), byId(once.flights))
		assert.deepStrictEqual(
			Array.sort(Array.dedupe(reversed.cancelled), Order.String),
			Array.sort(Array.dedupe(once.cancelled), Order.String)
		)
		assert.strictEqual(reversed.unmatchedCancellations, once.unmatchedCancellations)
		return true
	}
)

it('reads a flight number without the leading zeros one document prints and another drops', () => {
	assert.deepStrictEqual(
		Array.map(['0553', '553', '0', '000', '9611'], number => Schema.decodeSync(TripNumber)(number)),
		['553', '553', '0', '0', '9611']
	)
	assert.deepStrictEqual(Schema.decodeOption(TripNumber)('BA553'), Option.none())
})
