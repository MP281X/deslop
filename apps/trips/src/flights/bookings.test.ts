import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, Order, Predicate, Schema, String, Struct, pipe} from 'effect'

import {instantOf, mergeBooking} from './bookings.ts'
import type {FlightList, ReservationStatus} from './contract.ts'
import {FlightId, Flight, FlightTracking, Place, Traveller, TripNumber} from './contract.ts'
import {SavedFlight, SavedTraveller, publicFlight} from './saved.ts'
import {seatTicket} from './seating.ts'
import {arrivalClockOf, daysBetween, cancelledOf, placeLabel, placeOf} from './shared.ts'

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

function traveller(
	confirmation: string,
	name: Option.Option<string>,
	seat: Option.Option<string>,
	status: ReservationStatus = 'confirmed'
) {
	return Traveller.make({
		boardingGroup: Option.none(),
		boardingPass: false,
		coach: Option.none(),
		confirmation: Option.some(confirmation),
		name,
		seat,
		status,
		ticket: Option.none()
	})
}

function storedTraveller(held: Traveller) {
	return SavedTraveller.make(Struct.assign({seatOnPass: Option.none()}, held))
}

// One ticket for BA 553, or another flight on the same route, read under an id of its own as each shared ticket is.
function ticket(travellers: readonly (Traveller | SavedTraveller)[], number = '553', departs = DEPARTS) {
	return SavedFlight.make({
		...FLIGHT,
		departs,
		id: FlightId.make(`${number}00000-0d0a-4a5e-9d8f-5b2a1c3d4e5f`),
		number,
		travellers: Array.map(travellers, storedTraveller)
	})
}

// A cancellation of a whole booking, naming nobody.
function cancellation(code: string) {
	return ticket([traveller(code, Option.none(), Option.none(), 'cancelled')])
}

// A held or read flight as the store keeps it.
function stored(flight: Flight | SavedFlight) {
	return SavedFlight.make({
		...Struct.pick(flight, Struct.keys(SavedFlight.fields)),
		travellers: Array.map(flight.travellers, storedTraveller)
	})
}

// Who is on each flight, and whether it reads cancelled.
function upsert(current: readonly (Flight | SavedFlight)[], incoming: readonly (Flight | SavedFlight)[]) {
	return Array.map(mergeBooking(Array.map(current, stored), Array.map(incoming, stored)).flights, publicFlight)
}

function seating(flights: FlightList) {
	return Array.map(flights, flight => [
		flight.number,
		cancelledOf(flight),
		Array.map(flight.travellers, held => [
			Option.getOrElse(held.name, Function.constant('')),
			Option.getOrElse(held.seat, Function.constant('')),
			Option.getOrElse(held.confirmation, Function.constant('')),
			held.status
		])
	])
}

it('merges tickets for the same leg and retains live data only while its schedule matches', () => {
	const tracked = Flight.make({
		...FLIGHT,
		live: Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})),
		travellers: [traveller('ABC123', Option.some('Matteo Rossi'), Option.none())]
	})
	const again = ticket([traveller('abc123 ', Option.some('ROSSI/MATTEO MR'), Option.some('14A'))])
	assert.deepStrictEqual(
		Array.map(upsert([tracked], [again]), flight => [
			flight.id,
			flight.travellers,
			Option.flatMap(flight.live, Struct.get('departureGate'))
		]),
		[[FLIGHT.id, [traveller('abc123 ', Option.some('ROSSI/MATTEO MR'), Option.some('14A'))], Option.some('B12')]]
	)
	assert.deepStrictEqual(
		Array.map(
			upsert([tracked], [ticket(again.travellers, '553', DateTime.addDuration(DEPARTS, Duration.hours(3)))]),
			Struct.get('live')
		),
		[Option.none()]
	)
})

// Anna Bianchi on e-ticket 125 2345678901, in a given seat.
function anna(seat: string) {
	return Traveller.make(
		Struct.assign(traveller('XYZ789', Option.some('Anna Bianchi'), Option.some(seat)), {
			ticket: Option.some('125-2345678901')
		})
	)
}

// Alex Wu under booking N1.
function alex(seat: Option.Option<string>) {
	return traveller('N1', Option.some('Alex Wu'), seat)
}

it('adds each traveller a ticket names to the flight under their own reservation', () => {
	// The sole unnamed traveller under the same reservation can be named; an e-ticket can identify someone even when their seat changes.
	assert.deepStrictEqual(
		seating(
			upsert(
				[Flight.make({...FLIGHT, travellers: [traveller('ABC123', Option.none(), Option.some('13C'))]})],
				[
					ticket([traveller('ABC123', Option.some('Matteo Rossi'), Option.some('014C'))]),
					ticket([anna('14D')]),
					ticket([Traveller.make(Struct.assign(anna('15A'), {ticket: Option.some('1252345678901')}))])
				]
			)
		),
		[
			[
				'553',
				false,
				[
					['Matteo Rossi', '014C', 'ABC123', 'confirmed'],
					['Anna Bianchi', '15A', 'XYZ789', 'confirmed']
				]
			]
		]
	)
})

it('treats the same name and code as one traveller even when the ticket lists two seats', () => {
	const first = Traveller.make(Struct.assign(alex(Option.some('15A')), {boardingPass: true}))
	const second = Traveller.make(Struct.assign(alex(Option.some('15B')), {boardingPass: true}))
	const both = upsert(upsert([], [ticket([first])]), [ticket([second])])
	assert.deepStrictEqual(both[0]?.travellers, [second])
	const together = ticket([first, second])
	assert.deepStrictEqual(upsert(both, [together]), both)
	const savedTogether = upsert([], [together])
	assert.deepStrictEqual(savedTogether[0]?.travellers, [second])
	assert.deepStrictEqual(upsert(savedTogether, [together]), savedTogether)
	const unseated = upsert([], [ticket([alex(Option.none()), alex(Option.none())])])
	assert.lengthOf(unseated[0]?.travellers ?? [], 1)
	assert.deepStrictEqual(upsert(unseated, [ticket([alex(Option.none()), alex(Option.none())])]), unseated)
})

it('folds saved duplicates into the first place on re-import without moving other travellers', () => {
	const other = traveller('N1', Option.some('Ada Byron'), Option.some('7D'))
	const held = ticket([
		Traveller.make(Struct.assign(alex(Option.some('12A')), {name: Option.some('WU/ALEX MR')})),
		other,
		alex(Option.some('13B'))
	])
	const incoming = alex(Option.some('14C'))
	assert.deepStrictEqual(upsert([held], [ticket([incoming])])[0]?.travellers, [incoming, other])
})

function seatedPass(seat: string) {
	return SavedFlight.make({
		...FLIGHT,
		travellers: [
			SavedTraveller.make(
				Struct.assign(alex(Option.some(seat)), {boardingPass: true, seatOnPass: Option.some<true>(true)})
			)
		]
	})
}

it('keeps a saved pass seat when assigning the first e-ticket to the unnumbered rows', () => {
	const numbered = Traveller.make(Struct.assign(alex(Option.some('12A')), {ticket: Option.some('1250000000001')}))

	const saved = mergeBooking(
		[
			SavedFlight.make({
				...FLIGHT,
				travellers: [storedTraveller(alex(Option.some('12A'))), ...seatedPass('13B').travellers]
			})
		],
		[ticket([Traveller.make(Struct.assign(numbered, {seat: Option.some('14C')}))])]
	)
	assert.deepStrictEqual(saved.flights[0]?.travellers, [
		SavedTraveller.make(
			Struct.assign(numbered, {boardingPass: true, seat: Option.some('13B'), seatOnPass: Option.some<true>(true)})
		)
	])
})

it('gives unnumbered rows to a new e-ticket without touching a different e-ticket', () => {
	const first = Traveller.make(Struct.assign(alex(Option.some('12A')), {ticket: Option.some('1250000000001')}))
	const second = Traveller.make(Struct.assign(alex(Option.some('14C')), {ticket: Option.some('1250000000002')}))
	const unnumbered = [alex(Option.some('15D')), alex(Option.some('16E'))]
	const held = ticket([first, ...unnumbered])
	assert.deepStrictEqual(upsert([held], [ticket([second])])[0]?.travellers, [first, second])
	const reissued = Traveller.make(Struct.assign(first, {seat: Option.some('14C')}))
	assert.deepStrictEqual(upsert([held], [ticket([reissued])])[0]?.travellers, [reissued, ...unnumbered])
})

it('keeps one unnumbered traveller alongside the different e-tickets', () => {
	const first = Traveller.make(Struct.assign(alex(Option.some('12A')), {ticket: Option.some('1250000000001')}))
	const second = Traveller.make(Struct.assign(alex(Option.some('13B')), {ticket: Option.some('1250000000002')}))
	const revised = alex(Option.some('14C'))
	const incoming = ticket([revised])
	const held = ticket([first, second, alex(Option.some('15D')), alex(Option.some('16E'))])
	assert.deepStrictEqual(upsert([held], [incoming])[0]?.travellers, [first, second, revised])
	const added = upsert([ticket([first, second])], [incoming])
	assert.deepStrictEqual(added[0]?.travellers, [first, second, revised])
	assert.deepStrictEqual(upsert(added, [incoming]), added)
})

it('keeps the seat printed on the pass over the seat in the confirmation regardless of order', () => {
	const booking = ticket([alex(Option.some('12A'))])
	const pass = seatedPass('14C')
	assert.deepStrictEqual(mergeBooking([booking], [pass]).flights[0]?.travellers, pass.travellers)
	assert.deepStrictEqual(mergeBooking([pass], [booking]).flights[0]?.travellers, pass.travellers)
})

it('updates the seat when a seatless pass is followed by a reissued pass', () => {
	const pass = seatedPass('14C')
	const saved = mergeBooking(
		[ticket([alex(Option.some('12A'))])],
		[ticket([Traveller.make(Struct.assign(alex(Option.none()), {boardingPass: true}))]), pass]
	)
	assert.deepStrictEqual(saved.flights[0]?.travellers, pass.travellers)
})

it('lets either a confirmation or a second pass update a seat saved without provenance', () => {
	const legacy = ticket([Traveller.make(Struct.assign(alex(Option.some('12A')), {boardingPass: true}))])
	const confirmation = ticket([alex(Option.some('14C'))])
	const pass = seatedPass('14C')
	assert.deepStrictEqual(mergeBooking([legacy], [confirmation]).flights[0]?.travellers, [
		SavedTraveller.make(Struct.assign(alex(Option.some('14C')), {boardingPass: true, seatOnPass: Option.none()}))
	])
	assert.deepStrictEqual(mergeBooking([legacy], [pass]).flights[0]?.travellers, pass.travellers)
})

it('cancels only the travellers of the reservation a cancellation names', () => {
	const both = upsert(
		[],
		[
			ticket([traveller('ONE', Option.some('Alice Hart'), Option.some('11A'))]),
			ticket([traveller('TWO', Option.some('Bob Stone'), Option.some('11B'))])
		]
	)
	// Bob is rebooked onto BA 543 on the same route, then BA 553's cancellation of his booking arrives.
	const rebooked = upsert(
		upsert(both, [ticket([traveller('TWO', Option.some('Bob Stone'), Option.some('20C'))], '543')]),
		[
			ticket(
				[traveller('TWO', Option.some('Bob Stone'), Option.none(), 'cancelled')],
				'553',
				DateTime.addDuration(DEPARTS, Duration.minutes(30))
			)
		]
	)
	// The flight he left no longer holds him, so its cancellation changes nothing.
	assert.deepStrictEqual(seating(rebooked), [
		['553', false, [['Alice Hart', '11A', 'ONE', 'confirmed']]],
		['543', false, [['Bob Stone', '20C', 'TWO', 'confirmed']]]
	])
	// A cancellation changes no time another traveller's ticket gave.
	assert.deepStrictEqual(Array.map(rebooked, Struct.get('departs')), [DEPARTS, DEPARTS])
	// A cancellation that names nobody covers its whole reservation; the flight reads cancelled once nobody is left booked.
	assert.deepStrictEqual(Array.map(upsert(both, [cancellation('TWO')]), cancelledOf), [false])
	assert.deepStrictEqual(seating(upsert(both, [cancellation('TWO'), cancellation('ONE')])), [
		[
			'553',
			true,
			[
				['Alice Hart', '11A', 'ONE', 'cancelled'],
				['Bob Stone', '11B', 'TWO', 'cancelled']
			]
		]
	])
})

it('changes nobody for a cancellation naming nobody without a code anyone on the flight holds', () => {
	const ada = upsert(
		[],
		[
			ticket([traveller('Y2', Option.some('Ada Byron'), Option.some('3A'))]),
			ticket([
				Traveller.make(
					Struct.assign(traveller('', Option.some('Grace Hopper'), Option.some('3B')), {confirmation: Option.none()})
				)
			])
		]
	)
	assert.deepStrictEqual(
		upsert(ada, [
			ticket([
				Traveller.make(
					Struct.assign(traveller('', Option.none(), Option.none(), 'cancelled'), {confirmation: Option.none()})
				)
			])
		]),
		ada
	)
	assert.deepStrictEqual(upsert(ada, [cancellation('NONE1')]), ada)
	// A cancellation that names nobody still covers the booking whose code it gives.
	assert.deepStrictEqual(seating(upsert(ada, [cancellation('Y2')])), [
		[
			'553',
			false,
			[
				['Ada Byron', '3A', 'Y2', 'cancelled'],
				['Grace Hopper', '3B', '', 'confirmed']
			]
		]
	])
})

it('saves no flight for a cancellation of travellers nobody holds', () => {
	assert.deepStrictEqual(
		upsert(
			[],
			[
				ticket(
					[
						Traveller.make(
							Struct.assign(traveller('', Option.none(), Option.none(), 'cancelled'), {confirmation: Option.none()})
						)
					],
					'490'
				)
			]
		),
		[]
	)
	assert.deepStrictEqual(
		upsert([], [ticket([traveller('ZZ9', Option.some('Ada Byron'), Option.none(), 'cancelled')])]),
		[]
	)
	// A flight others are on gains nobody from a cancellation naming someone it never held.
	const ada = upsert([], [ticket([traveller('Y2', Option.some('Ada Byron'), Option.some('3A'))])])
	assert.deepStrictEqual(
		upsert(ada, [ticket([traveller('Q7', Option.some('Grace Hopper'), Option.none(), 'cancelled')])]),
		ada
	)
})

it('finds a traveller by their e-ticket under a new booking code', () => {
	const recoded = upsert(
		[],
		[
			ticket([anna('14D')]),
			ticket([
				Traveller.make(
					Struct.assign(anna('014D'), {confirmation: Option.some('NEW42'), ticket: Option.some('1252345678901')})
				)
			])
		]
	)
	assert.deepStrictEqual(seating(recoded), [['553', false, [['Anna Bianchi', '014D', 'NEW42', 'confirmed']]]])
})

// Alex Kim, of whom booking TWINS holds two, each on an e-ticket of their own.
function kim(
	seat: Option.Option<string>,
	ticketNumber: Option.Option<string>,
	status: ReservationStatus = 'confirmed'
) {
	return Traveller.make(
		Struct.assign(traveller('TWINS', Option.some('Alex Kim'), seat, status), {ticket: ticketNumber})
	)
}

it('changes neither of two travellers of one name when a ticket could mean either', () => {
	const twins = upsert(
		[],
		[
			ticket([
				kim(Option.some('14A'), Option.some('1250000000001')),
				kim(Option.some('14B'), Option.some('125-0000000002'))
			])
		]
	)
	assert.deepStrictEqual(upsert(twins, [ticket([kim(Option.some('14A'), Option.none(), 'cancelled')])]), twins)
	// The e-ticket says which one; a cancellation listing both cancels both.
	assert.deepStrictEqual(
		seating(upsert(twins, [ticket([kim(Option.none(), Option.some('125 0000000002'), 'cancelled')])])),
		[
			[
				'553',
				false,
				[
					['Alex Kim', '14A', 'TWINS', 'confirmed'],
					['Alex Kim', '14B', 'TWINS', 'cancelled']
				]
			]
		]
	)
	assert.isTrue(
		Array.every(
			upsert(twins, [
				ticket([
					kim(Option.none(), Option.some('1250000000001'), 'cancelled'),
					kim(Option.none(), Option.some('1250000000002'), 'cancelled')
				])
			]),
			cancelledOf
		)
	)
})

it('keeps travellers apart by names in any script and by different e-tickets for the same name', () => {
	const first = Traveller.make(
		Struct.assign(traveller('TWO', Option.some('Sam Lee'), Option.some('12A')), {ticket: Option.some('1250000000001')})
	)
	const second = Traveller.make(
		Struct.assign(traveller('TWO', Option.some('Sam Lee'), Option.some('12B')), {ticket: Option.some('1250000000002')})
	)
	const passengers = upsert(
		[],
		[
			ticket([traveller('ONE', Option.some('王小明'), Option.some('11A'))]),
			ticket([traveller('ONE', Option.some('김민지'), Option.some('11B'))]),
			ticket([first, second, second])
		]
	)
	const expected = [
		[
			'553',
			false,
			[
				['王小明', '11A', 'ONE', 'confirmed'],
				['김민지', '11B', 'ONE', 'confirmed'],
				['Sam Lee', '12A', 'TWO', 'confirmed'],
				['Sam Lee', '12B', 'TWO', 'confirmed']
			]
		]
	]
	assert.deepStrictEqual(seating(passengers), expected)
	// Each pass shared again finds the person it names, never the other of the same name.
	assert.deepStrictEqual(
		seating(
			upsert(passengers, [
				ticket([Traveller.make(Struct.assign(second, {name: Option.some('LEE/SAM MR')}))]),
				ticket([traveller('ONE', Option.some('김민지'), Option.some('11B'))]),
				ticket([first, second])
			])
		),
		expected
	)
	// The whole pass shared again changes nothing.
	assert.deepStrictEqual(upsert(passengers, [ticket(Array.flatMap(passengers, Struct.get('travellers')))]), passengers)
})

it('moves a rebooked traveller to the new service, a flight of its own that lends nothing of the old one', () => {
	const bob = Traveller.make(
		Struct.assign(traveller('TWO', Option.some('Bob Stone'), Option.some('11B')), {
			boardingGroup: Option.some('2'),
			boardingPass: true
		})
	)
	const boarding = {
		...FLIGHT,
		boardingAt: Option.some(DateTime.subtractDuration(DEPARTS, Duration.minutes(40))),
		live: Option.some(
			Schema.decodeSync(FlightTracking)({
				checkedAt: 1,
				departureGate: 'B12',
				departureTerminal: '3',
				state: 'scheduled'
			})
		)
	}
	// The new ticket prints no boarding time, seat or group, so the new flight has none of the old one's, nor its boarding pass, and its own id keeps the old flight's alerts and Live Activity apart.
	const unseated = traveller('TWO', Option.some('Bob Stone'), Option.none())
	assert.deepStrictEqual(
		Array.map(upsert([Flight.make({...boarding, travellers: [bob]})], [ticket([unseated], '543')]), flight => [
			flight.id,
			flight.number,
			flight.boardingAt,
			flight.live,
			flight.travellers
		]),
		[[ticket([], '543').id, '543', Option.none(), Option.none(), [unseated]]]
	)
	// Moved off a flight others stay on, he brings no seat either.
	assert.deepStrictEqual(
		seating(
			upsert(
				[
					Flight.make({...boarding, travellers: [traveller('ONE', Option.some('Alice Hart'), Option.some('11A')), bob]})
				],
				[ticket([unseated], '543')]
			)
		),
		[
			['553', false, [['Alice Hart', '11A', 'ONE', 'confirmed']]],
			['543', false, [['Bob Stone', '', 'TWO', 'confirmed']]]
		]
	)
})

it('moves only the travellers a rebooking names, and the whole booking only when it names nobody', () => {
	const shared = upsert(
		[],
		[
			ticket([
				traveller('AB', Option.some('Alice Hart'), Option.some('1A')),
				traveller('AB', Option.some('Bob Stone'), Option.some('1B'))
			]),
			ticket([traveller('C', Option.some('Carol Diaz'), Option.some('1C'))])
		]
	)
	const alice = upsert(shared, [ticket([traveller('AB', Option.some('Alice Hart'), Option.some('4A'))], '554')])
	const expected = [
		[
			'553',
			false,
			[
				['Bob Stone', '1B', 'AB', 'confirmed'],
				['Carol Diaz', '1C', 'C', 'confirmed']
			]
		],
		['554', false, [['Alice Hart', '4A', 'AB', 'confirmed']]]
	]
	assert.deepStrictEqual(seating(alice), expected)
	// Bob's pass for the flight he is still on moves nobody.
	assert.deepStrictEqual(
		seating(upsert(alice, [ticket([traveller('AB', Option.some('Bob Stone'), Option.some('1B'))])])),
		expected
	)
	// A schedule change naming nobody moves the whole booking, and only it.
	assert.deepStrictEqual(seating(upsert(shared, [ticket([traveller('AB', Option.none(), Option.none())], '554')])), [
		['553', false, [['Carol Diaz', '1C', 'C', 'confirmed']]],
		[
			'554',
			false,
			[
				['Alice Hart', '', 'AB', 'confirmed'],
				['Bob Stone', '', 'AB', 'confirmed']
			]
		]
	])
})

// A BA flight between two airports, its hours from DEPARTS, read under an id of its own.
function leg(travellers: readonly Traveller[], number: string, from: string, to: string, hours: number, length = 1.5) {
	return Flight.make({
		...FLIGHT,
		arrives: DateTime.addDuration(DEPARTS, Duration.hours(hours + length)),
		departs: DateTime.addDuration(DEPARTS, Duration.hours(hours)),
		from: Schema.decodeSync(Place)({code: from, name: from, timeZone: 'UTC'}),
		id: FlightId.make(
			`${String.padStart(number, 4, '0')}${String.padStart(`${hours}`, 4, '0')}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`
		),
		number,
		to: Schema.decodeSync(Place)({code: to, name: to, timeZone: 'UTC'}),
		travellers
	})
}

// Bob Stone on e-ticket 125 1111111111 under booking RTN.
function stone(seat: Option.Option<string>) {
	return Traveller.make(
		Struct.assign(traveller('RTN', Option.some('Bob Stone'), seat), {ticket: Option.some('1251111111111')})
	)
}

// Bob Stone on the same e-ticket under Ryanair's booking FR1.
function ryan(seat: Option.Option<string>) {
	return Traveller.make(Struct.assign(stone(seat), {confirmation: Option.some('FR1')}))
}

it('moves nobody off another leg of the booking on a pass for one leg', () => {
	// BA 450 on the 21st, its return BA 451 that evening, and BA 450 again on the 22nd.
	const journey = upsert(
		[],
		[
			leg([stone(Option.some('14A'))], '450', 'LHR', 'EDI', 0),
			leg([stone(Option.none())], '451', 'EDI', 'LHR', 5),
			leg([stone(Option.none())], '450', 'LHR', 'EDI', 24)
		]
	)
	assert.deepStrictEqual(upsert(journey, [leg([stone(Option.some('14A'))], '450', 'LHR', 'EDI', 0)]), journey)
	// A confirmation of the whole new journey moves him off the flight it lacks.
	assert.deepStrictEqual(
		Array.map(
			upsert(journey, [
				leg([stone(Option.none())], '450', 'LHR', 'EDI', 24),
				leg([stone(Option.none())], '451', 'EDI', 'LHR', 30)
			]),
			flight => [flight.number, flight.departs, flight.travellers.length]
		),
		[
			['450', DateTime.addDuration(DEPARTS, Duration.hours(24)), 1],
			['451', DateTime.addDuration(DEPARTS, Duration.hours(30)), 1]
		]
	)
})

it('moves a traveller one e-ticket identifies onto a flight sharing either airport, unless one leads into the other', () => {
	const stansted = [leg([ryan(Option.some('3A'))], '1234', 'BGY', 'STN', 0, 2)]
	assert.deepStrictEqual(seating(upsert(stansted, [leg([ryan(Option.none())], '8810', 'STN', 'CDG', 1)])), [
		['8810', false, [['Bob Stone', '', 'FR1', 'confirmed']]]
	])
	// Leaving after he lands is his connection, and the first leg stays.
	assert.lengthOf(upsert(stansted, [leg([ryan(Option.some('9C'))], '8810', 'STN', 'CDG', 3)]), 2)
	// A first leg rebooked to the next day leaves the connection it no longer reaches to its own ticket.
	assert.lengthOf(
		upsert(
			[leg([ryan(Option.some('3A'))], '206', 'STN', 'DUB', 3)],
			[leg([ryan(Option.none())], '777', 'BGY', 'STN', 24, 2)]
		),
		2
	)
})

it('gives a rebooked flight on the old route everyone, whichever leg the itinerary lists first', () => {
	// Ada and Bob under one booking on BA 553; the rebooked itinerary prints BA 557 for the booking, and Ada's e-ticket on a feeder into Heathrow while BA 553 was in the air.
	const ada = Traveller.make(
		Struct.assign(traveller('PNR', Option.some('Ada Byron'), Option.some('3A')), {ticket: Option.some('1252222222222')})
	)
	const saved = [leg([ada, traveller('PNR', Option.some('Bob Stone'), Option.some('3B'))], '553', 'LHR', 'FCO', 0, 3)]
	const replacement = leg([traveller('PNR', Option.none(), Option.none())], '557', 'LHR', 'FCO', 4, 3)
	const feeder = leg([Traveller.make(Struct.assign(ada, {seat: Option.none()}))], '1441', 'EDI', 'LHR', 1, 1)
	const expected = [
		['1441', false, [['Ada Byron', '', 'PNR', 'confirmed']]],
		[
			'557',
			false,
			[
				['Ada Byron', '', 'PNR', 'confirmed'],
				['Bob Stone', '', 'PNR', 'confirmed']
			]
		]
	]
	assert.deepStrictEqual(seating(upsert(saved, [replacement, feeder])), expected)
	assert.deepStrictEqual(seating(upsert(saved, [feeder, replacement])), expected)
})

it('a feeder that names its traveller frees them for the rebooked onward flight', () => {
	// Ada flies BOS→JFK, then with Bob on BA 553; the rebooking names Ada on a JFK→LHR flight while her first leg is in the air, and prints BA 557 for the booking.
	const ada = Traveller.make(
		Struct.assign(traveller('PNR', Option.some('Ada Byron'), Option.some('3A')), {ticket: Option.some('1252222222222')})
	)
	const saved = [
		leg([ada], '100', 'BOS', 'JFK', 0, 2),
		leg([ada, traveller('PNR', Option.some('Bob Stone'), Option.some('3B'))], '553', 'LHR', 'FCO', 10, 3)
	]
	const feeder = leg([Traveller.make(Struct.assign(ada, {seat: Option.none()}))], '178', 'JFK', 'LHR', 1, 7)
	const replacement = leg([traveller('PNR', Option.none(), Option.none())], '557', 'LHR', 'FCO', 12, 3)
	const expected = [
		['178', false, [['Ada Byron', '', 'PNR', 'confirmed']]],
		[
			'557',
			false,
			[
				['Ada Byron', '', 'PNR', 'confirmed'],
				['Bob Stone', '', 'PNR', 'confirmed']
			]
		]
	]
	assert.deepStrictEqual(seating(upsert(saved, [replacement, feeder])), expected)
	assert.deepStrictEqual(seating(upsert(saved, [feeder, replacement])), expected)
})

it('moves only the traveller a rebooking identifies, and neither of two it could mean', () => {
	const twins = upsert(
		[],
		[
			ticket(
				[kim(Option.some('14A'), Option.some('1250000000001')), kim(Option.some('14B'), Option.some('125-0000000002'))],
				'410'
			)
		]
	)
	assert.deepStrictEqual(seating(upsert(twins, [ticket([kim(Option.none(), Option.some('1250000000001'))], '411')])), [
		['410', false, [['Alex Kim', '14B', 'TWINS', 'confirmed']]],
		['411', false, [['Alex Kim', '', 'TWINS', 'confirmed']]]
	])
	assert.deepStrictEqual(
		Array.map(upsert(twins, [ticket([kim(Option.none(), Option.none())], '411')]), flight => [
			flight.number,
			flight.travellers.length
		]),
		[
			['410', 2],
			['411', 1]
		]
	)
})

it('reinstates a cancelled traveller only on a ticket naming them', () => {
	const sam = traveller('KIM1', Option.some('Sam Kim'), Option.some('7B'), 'cancelled')
	const held = [
		Flight.make({...FLIGHT, travellers: [traveller('KIM1', Option.some('Jo Kim'), Option.some('7A')), sam]})
	]
	const booking = traveller('KIM1', Option.none(), Option.none())
	assert.deepStrictEqual(seating(upsert(held, [ticket([booking], '554')])), [
		['553', true, [['Sam Kim', '7B', 'KIM1', 'cancelled']]],
		['554', false, [['Jo Kim', '', 'KIM1', 'confirmed']]]
	])
	assert.deepStrictEqual(upsert(held, [ticket([booking])]), held)
})

it('keeps every segment of one ticket, even two on one route', () => {
	const multi = [
		ticket([traveller('MULTI', Option.none(), Option.none())], '901', DateTime.makeUnsafe('2026-12-03T09:00:00Z')),
		ticket([traveller('MULTI', Option.none(), Option.none())], '902', DateTime.makeUnsafe('2026-12-07T09:00:00Z'))
	]
	const saved = upsert([], multi)
	assert.deepStrictEqual(Array.map(saved, Struct.get('number')), ['901', '902'])
	assert.deepStrictEqual(upsert(saved, multi), saved)
	// A pass for one of them, days from the other, replaces neither.
	assert.deepStrictEqual(
		Array.map(
			upsert(saved, [
				ticket(
					[traveller('MULTI', Option.some('Ada Byron'), Option.some('2C'))],
					'902',
					DateTime.makeUnsafe('2026-12-07T09:00:00Z')
				)
			]),
			Struct.get('number')
		),
		['901', '902']
	)
})

it('updates the traveller a pass names on a flight joined from rows saved before names were read', () => {
	const joined = Flight.make({
		...FLIGHT,
		travellers: [
			traveller('ONE', Option.none(), Option.some('11A')),
			traveller('TWO', Option.none(), Option.some('11B'))
		]
	})
	assert.deepStrictEqual(
		seating(upsert([joined], [ticket([traveller('TWO', Option.some('Bob Stone'), Option.some('11B'))])])),
		[
			[
				'553',
				false,
				[
					['', '11A', 'ONE', 'confirmed'],
					['Bob Stone', '11B', 'TWO', 'confirmed']
				]
			]
		]
	)
})

it('keeps one flight number on two local dates as two services, however close in hours', () => {
	// 21:00 on 1 December and 16:00 on 2 December in Rome, nineteen hours apart.
	const services = upsert(
		[],
		[
			ticket(
				[traveller('DAY1', Option.some('Ada Byron'), Option.some('3A'))],
				'801',
				DateTime.makeUnsafe('2026-12-01T20:00:00Z')
			)
		]
	)
	assert.deepStrictEqual(
		seating(
			upsert(services, [
				ticket(
					[traveller('DAY2', Option.some('Ada Byron'), Option.some('3A'))],
					'801',
					DateTime.makeUnsafe('2026-12-02T15:00:00Z')
				)
			])
		),
		[
			['801', false, [['Ada Byron', '3A', 'DAY1', 'confirmed']]],
			['801', false, [['Ada Byron', '3A', 'DAY2', 'confirmed']]]
		]
	)
	// The same evening's ticket, printed with another hour, is still that service.
	assert.lengthOf(
		upsert(services, [
			ticket(
				[traveller('DAY1', Option.some('Ada Byron'), Option.some('3A'))],
				'801',
				DateTime.makeUnsafe('2026-12-01T22:30:00Z')
			)
		]),
		1
	)
})

it('keeps distinct legs of the same flight number as distinct flights', () => {
	const held = Flight.make({...FLIGHT, travellers: [traveller('ONE', Option.some('Ada Byron'), Option.none())]})
	assert.lengthOf(
		upsert(
			[held],
			[
				Flight.make({
					...FLIGHT,
					departs: DateTime.addDuration(DEPARTS, Duration.hours(15)),
					from: FLIGHT.to,
					id: FlightId.make('bbbbbbbb-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
					to: FLIGHT.from,
					travellers: held.travellers
				})
			]
		),
		2
	)
})

it('a destination correction keeps the saved leg but not the old route’s report', () => {
	const person = traveller('ROUTE', Option.some('Ada Lane'), Option.none())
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
		travellers: [person]
	})
	const correction = Flight.make({
		...Struct.pick(ticket([person]), Struct.keys(Flight.fields)),
		to: Schema.decodeSync(Place)({code: 'STN', name: 'Stansted', timeZone: 'Europe/London'})
	})
	assert.deepStrictEqual(
		Array.map(upsert([before], [correction]), saved => [saved.id, saved.to, saved.live]),
		[[before.id, correction.to, Option.none()]]
	)
})

export class BookingLeg extends Schema.Class<BookingLeg, {readonly brand: unique symbol}>('trips/BookingLeg')({
	confirmation: Schema.Literals(['A1', 'B2', 'C3']),
	name: Schema.Literals(['Ada', 'Bob']),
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
	return SavedFlight.make({
		...Struct.pick(FLIGHT, Struct.keys(SavedFlight.fields)),
		departs: DateTime.addDuration(DEPARTS, Duration.hours(bookingLeg.offset)),
		from: Schema.decodeSync(Place)({
			code: from,
			name: from,
			timeZone: from === 'FCO' ? 'Europe/Rome' : 'Europe/London'
		}),
		id,
		number: bookingLeg.number,
		to: Schema.decodeSync(Place)({code: to, name: to, timeZone: to === 'FCO' ? 'Europe/Rome' : 'Europe/London'}),
		travellers: [
			storedTraveller(
				traveller(
					bookingLeg.confirmation,
					Option.some(bookingLeg.name),
					Option.some(bookingLeg.seat),
					bookingLeg.status
				)
			)
		]
	})
}

function byId(flights: readonly SavedFlight[]) {
	return pipe(flights, Array.map(publicFlight), Array.sortWith(Struct.get('id'), Order.String))
}

// Each flight's occupants as a set: the order the segments named them in is the document's, not the merge's.
function summary(flights: readonly SavedFlight[]) {
	return Array.map(byId(flights), flight => [
		flight.id,
		flight.number,
		Option.getOrElse(flight.from.code, Function.constant('')),
		pipe(
			flight.travellers,
			Array.map(
				held =>
					`${Option.getOrElse(held.name, Function.constant(''))}:${Option.getOrElse(held.confirmation, Function.constant(''))}:${held.status}`
			),
			Array.sort(Order.String)
		)
	])
}

it.prop(
	'merging the same booking twice changes nothing, and a booking’s segment order changes nothing',
	[Schema.Array(BookingLeg), Schema.Array(BookingLeg)],
	properties => {
		const currentLegs = properties[0]
		const incomingLegs = properties[1]
		// One ticket's segments, each traveller named once; two statuses for one traveller are the document contradicting itself, not a merge order.
		const oneTicket = incomingLegs[0]?.confirmation
		if (
			Predicate.isUndefined(oneTicket) ||
			Array.some(incomingLegs, segment => segment.confirmation !== oneTicket) ||
			Array.dedupe(Array.map(incomingLegs, Struct.get('name'))).length !== incomingLegs.length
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
		assert.deepStrictEqual(summary(reversed.flights), summary(once.flights))
		assert.deepStrictEqual(
			Array.sort(Array.dedupe(reversed.cancelled), Order.String),
			Array.sort(Array.dedupe(once.cancelled), Order.String)
		)
		assert.strictEqual(reversed.unmatchedCancellations, once.unmatchedCancellations)
		return true
	}
)

it('two travellers’ segments of one ticket on the same service merge the same in either order', () => {
	const incoming = Array.map(
		[
			BookingLeg.make({
				confirmation: 'C3',
				name: 'Ada',
				number: '801',
				offset: 1,
				origin: 'FCO',
				seat: '2B',
				status: 'confirmed'
			}),
			BookingLeg.make({
				confirmation: 'C3',
				name: 'Bob',
				number: '801',
				offset: 2,
				origin: 'FCO',
				seat: '1A',
				status: 'confirmed'
			})
		],
		(segment, index) => legFlight(segment, flightId('incoming', index))
	)
	assert.deepStrictEqual(
		byId(mergeBooking([], Array.reverse(incoming)).flights),
		byId(mergeBooking([], incoming).flights)
	)
})

it('ignores a cancellation for the old reservation after an e-ticket is rebooked', () => {
	const original = anna('14D')
	const replacement = Traveller.make(Struct.assign(original, {confirmation: Option.some('NEW123')}))
	const rebooked = upsert([ticket([original])], [ticket([replacement])])
	const result = upsert(rebooked, [ticket([Traveller.make(Struct.assign(original, {status: 'cancelled' as const}))])])
	assert.deepStrictEqual(result, rebooked)
	assert.deepStrictEqual(Array.map(result, cancelledOf), [false])
})

// A document for BA 553 as its reader returned it, under an id of its own: a boarding pass when it prints a seat.
function read(id: number, number: string, name: string, seat = Option.none<string>()) {
	return SavedFlight.make({
		...FLIGHT,
		id: FlightId.make(`00000000-0000-4000-8000-${String.padStart(`${id}`, 12, '0')}`),
		number,
		travellers: [
			SavedTraveller.make(
				Struct.assign(traveller('DEMO01', Option.some(name), seat), {
					boardingPass: Option.isSome(seat),
					seatOnPass: Option.as(seat, true as const)
				})
			)
		]
	})
}

it('reads a flight number without the leading zeros one document prints and another drops', () => {
	assert.deepStrictEqual(
		Array.map(['0553', '553', '0', '000', '9611'], number => Schema.decodeSync(TripNumber)(number)),
		['553', '553', '0', '0', '9611']
	)
	assert.deepStrictEqual(Schema.decodeOption(TripNumber)('BA553'), Option.none())
})

// Who sits where on each flight, by name.
function seats(flights: readonly SavedFlight[]) {
	return Array.map(flights, flight => [
		flight.number,
		pipe(
			flight.travellers,
			Array.map(held => [
				Option.getOrElse(held.name, Function.constant('')),
				Option.getOrElse(held.seat, Function.constant(''))
			]),
			Array.sortWith(row => Array.join(row, ' '), Order.String)
		)
	])
}

it('keeps one flight, both passengers and the pass seat for a PDF and a pass in any order, batch and replay', () => {
	const pdf = read(1, '553', 'EVA LEE')
	const pass = read(2, '553', 'EVA LEE', Option.some('12A'))
	const other = read(3, '553', 'MAX LEE')
	for (const order of [
		[pdf, pass, other],
		[pdf, other, pass],
		[pass, pdf, other],
		[pass, other, pdf],
		[other, pdf, pass],
		[other, pass, pdf]
	]) {
		for (const batches of [[order], [Array.take(order, 1), Array.drop(order, 1)], Array.map(order, Array.of)]) {
			const merged = Array.reduce([...batches, ...batches], Array.empty<SavedFlight>(), (current, batch) =>
				Array.map(mergeBooking(current, batch).flights, stored)
			)
			assert.deepStrictEqual(seats(merged), [
				[
					'553',
					[
						['EVA LEE', '12A'],
						['MAX LEE', '']
					]
				]
			])
		}
	}
})

it('joins a flight saved with a leading zero to its pass, and keeps a second saved row of that service whole', () => {
	const pass = read(2, '553', 'EVA LEE', Option.some('12A'))
	assert.deepStrictEqual(seats(mergeBooking([read(1, '0553', 'EVA LEE')], [pass]).flights), [
		['553', [['EVA LEE', '12A']]]
	])
	assert.deepStrictEqual(seats(mergeBooking([read(1, '0553', 'EVA LEE'), read(3, '553', 'MAX LEE')], [pass]).flights), [
		['553', [['EVA LEE', '12A']]],
		['553', [['MAX LEE', '']]]
	])
})

it('keeps a coach printed alone apart from a seat, and reads a seat saved before coaches as it was saved', () => {
	const ada = traveller('TRAIN', Option.some('Ada Lane'), Option.none())
	const coachOnly = Traveller.make(Struct.assign(ada, {coach: Option.some('7')}))
	const seated = Traveller.make(Struct.assign(ada, {coach: Option.some('7'), seat: Option.some('9A')}))
	const legacyPair = Traveller.make(Struct.assign(ada, {seat: Option.some('7 9A')}))
	const legacyLone = Traveller.make(Struct.assign(ada, {seat: Option.some('7')}))
	assert.deepStrictEqual(
		Array.map([coachOnly, seated, legacyPair, legacyLone], held => placeOf(held, 'train')),
		[
			{coach: Option.some('7'), seat: Option.none()},
			{coach: Option.some('7'), seat: Option.some('9A')},
			{coach: Option.some('7'), seat: Option.some('9A')},
			// Saved before coaches were kept, a lone value could be either, so it stays the seat it was saved as.
			{coach: Option.none(), seat: Option.some('7')}
		]
	)
	assert.deepStrictEqual(
		Array.map([coachOnly, seated, legacyPair], held => placeLabel(held, 'train')),
		[Option.some('Coach 7'), Option.some('7 9A'), Option.some('7 9A')]
	)
	// A flight's seat never splits.
	assert.deepStrictEqual(placeOf(legacyPair, 'flight').coach, Option.none())
	// A ticket that moves the traveller to another coach takes the old seat with it, even when it prints none.
	const moved = seatTicket(
		[storedTraveller(legacyPair)],
		[SavedTraveller.make(Struct.assign(ada, {coach: Option.some('8'), seatOnPass: Option.none()}))]
	)
	assert.deepStrictEqual(
		Array.map(moved.travellers, held => [held.coach, held.seat]),
		[[Option.some('8'), Option.none()]]
	)
})
