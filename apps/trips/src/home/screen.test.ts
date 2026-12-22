import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, String, Struct} from 'effect'

import {lineOf, sharedCard, tripOf} from './screen.ts'

import {Flight, FlightId, FlightTracking, Place, Traveller} from '#flights/contract.ts'
import {itinerary} from '#itinerary/screen.ts'
import {lateWords} from '#itinerary/shared.ts'

function at(time: string, day = 23) {
	return DateTime.makeUnsafe(`2026-11-${day}T${time}:00Z`)
}

const NOW = at('07:00')

const UDINE = Schema.decodeSync(Place)({city: 'Udine', code: 'UD', name: 'Udine', timeZone: 'UTC'})
const MILANO = Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: 'Milano Centrale', timeZone: 'UTC'})

function seated(coach: Option.Option<string>, seat: Option.Option<string>, name = Option.none<string>()) {
	return Traveller.make({
		boardingGroup: Option.none(),
		boardingPass: false,
		coach,
		confirmation: Option.none(),
		name,
		seat,
		status: 'confirmed',
		ticket: Option.none()
	})
}

function train(
	id: string,
	options: {
		readonly arrives: DateTime.Utc
		readonly departs: DateTime.Utc
		readonly from?: Place
		readonly live?: FlightTracking
		readonly number: string
		readonly to?: Place
		readonly travellers?: readonly Traveller[]
	}
) {
	return Flight.make({
		airline: 'Trenitalia',
		airlineCode: 'R',
		arrives: options.arrives,
		boardingAt: Option.none(),
		departs: options.departs,
		from: options.from ?? UDINE,
		id: FlightId.make(`00000000-0000-4000-8000-${String.padStart(id, 12, '0')}`),
		live: Option.fromUndefinedOr(options.live),
		mode: 'train',
		number: options.number,
		to: options.to ?? MILANO,
		travellers: options.travellers ?? []
	})
}

// On board since 06:16, booked into Milano at 10:16 and running a minute late, from platform 6 in coach 8, seat 7B.
const ON_BOARD = train('1', {
	arrives: at('10:16'),
	departs: at('06:16'),
	live: Schema.decodeSync(FlightTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('10:17')),
		checkedAt: DateTime.toEpochMillis(NOW),
		departureActual: DateTime.toEpochMillis(at('06:16')),
		departureGate: '6',
		state: 'departed'
	}),
	number: '9713',
	travellers: [seated(Option.some('8'), Option.some('7B'))]
})

// Sunday's train back, booked in coach 3, seat 12A, not yet reported.
const LATER = train('2', {
	arrives: at('20:40', 25),
	departs: at('17:05', 25),
	from: MILANO,
	number: '9541',
	to: UDINE,
	travellers: [seated(Option.some('3'), Option.some('12A'))]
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
function named(name: string, seat: string) {
	return Traveller.make({...Struct.omit(seated(Option.some('8'), Option.some(seat)), []), name: Option.some(name)})
}

const PAIR = [named('Sam Rossi', '7B'), named('Alex Bianchi', '7C')]

function first(live: Partial<typeof FlightTracking.Encoded> = {}) {
	return train('3', {
		arrives: at('23:22'),
		departs: at('22:10'),
		from: MILANO,
		live: Schema.decodeSync(FlightTracking)({
			arrivalEstimated: DateTime.toEpochMillis(at('23:34')),
			checkedAt: DateTime.toEpochMillis(at('22:05')),
			departureEstimated: DateTime.toEpochMillis(at('22:22')),
			departureGate: '9',
			previousGate: '7',
			state: 'scheduled',
			...live
		}),
		number: '9737',
		to: VERONA,
		travellers: PAIR
	})
}

function second(state: FlightTracking['state'] = 'scheduled') {
	return train('4', {
		arrives: at('01:40', 24),
		departs: at('23:42'),
		from: VERONA,
		live: Schema.decodeSync(FlightTracking)({checkedAt: DateTime.toEpochMillis(at('22:05')), state}),
		number: '3522',
		to: UDINE,
		travellers: PAIR
	})
}

function shown(flights: readonly Flight[], now: DateTime.Utc) {
	return tripOf(Option.getOrThrow(itinerary(flights, now).next), now)
}

it('leads with the time left, then the late departure, the platform it moved to, both seats and a tight change', () => {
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
	assert.deepStrictEqual(Array.map(trip.legs[0].seats, Struct.get('seat')), [Option.some('7B'), Option.some('7C')])
	assert.deepStrictEqual(
		Option.map(trip.legs[1]?.change ?? Option.none(), Struct.pick(['text', 'tone'])),
		Option.some({text: '8\u00a0min to change', tone: Option.some('warning' as const)})
	)
})

it('says the connection is cancelled in the lead while the first train still runs well', () => {
	const trip = shown([first(), second('cancelled')], at('22:05'))
	assert.deepStrictEqual(
		[trip.lead.value, trip.lead.note, trip.lead.noteTone],
		['17\u00a0min', 'Connection cancelled, R 3522', Option.some('error')]
	)
	assert.deepStrictEqual(trip.legs[1]?.failed, Option.some('Cancelled'))
	assert.deepStrictEqual(
		Option.flatMap(trip.legs[1]?.change ?? Option.none(), Struct.get('tone')),
		Option.some('error' as const)
	)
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

it('lists each trip on one line with what needs a look', () => {
	const now = at('22:05')
	const rows = lineOf(itinerary([first(), second('cancelled'), LATER], now), {now, opened: []})
	assert.deepStrictEqual(
		Array.map(rows, row => [row.date, row.title, row.time, Option.map(row.alert, Struct.get('text'))]),
		[
			['23 Nov', 'Milano – Udine', '22:22', Option.some('Cancelled')],
			['25 Nov', 'Milano – Udine', '17:05', Option.none()]
		]
	)
})

it('keeps every trip on one line in the order it is travelled, the next one leading, and opens the rest where they stand', () => {
	const now = at('22:05')
	const gone = train('5', {arrives: at('11:00', 20), departs: at('09:00', 20), number: '9701'})
	const days = [gone, first(), second(), LATER]
	function open(options: {readonly opened?: readonly FlightId[]; readonly target?: FlightId}) {
		const board = itinerary(days, now, {target: Option.fromUndefinedOr(options.target)})
		return Array.map(lineOf(board, {now, opened: options.opened ?? []}), stop => [
			stop.past,
			stop.leads,
			Option.isSome(stop.trip)
		])
	}
	assert.deepStrictEqual(open({}), [
		[true, false, false],
		[false, true, true],
		[false, false, false]
	])
	// The trip on show and one opened before it both stand open beside the next; any of a trip's trains names it.
	assert.deepStrictEqual(open({opened: [gone.id], target: LATER.id}), [
		[true, false, true],
		[false, true, true],
		[false, false, true]
	])
	assert.deepStrictEqual(open({target: second().id}), open({}))
})

it('never leads with a flight last heard of in the air long ago', () => {
	const lost = train('8', {
		arrives: at('09:00'),
		departs: at('07:00'),
		live: Schema.decodeSync(FlightTracking)({checkedAt: DateTime.toEpochMillis(at('07:30')), state: 'airborne'}),
		number: '1'
	})
	const board = itinerary([lost, LATER], at('21:00'))
	assert.deepStrictEqual(Option.map(board.next, Struct.get('id')), Option.some(LATER.id))
})

function facts(code: string, travellers: readonly Traveller[]) {
	const ride = train('9', {arrives: at('12:00'), departs: at('10:00'), number: '1', travellers})
	return shown([Flight.make({...Struct.pick(ride, Struct.keys(Flight.fields)), airlineCode: code})], NOW).legs[0].facts
}

it('says any seat only on a regional train sold without one', () => {
	assert.deepStrictEqual(
		[
			facts('R', []),
			facts('RV', []),
			facts('FR', []),
			facts('R', [seated(Option.some('2'), Option.none())]),
			facts('R', [seated(Option.none(), Option.some('4A'))])
		],
		['Any seat', 'Any seat', '', '', '']
	)
})

it('shows a share as the trip it landed in, its train alone with each code over the seat it belongs to', () => {
	const alex = seated(Option.some('5'), Option.some('3D'), Option.some('Alex Bianchi'))
	const sam = seated(Option.some('5'), Option.some('3C'), Option.some('Sam Rossi'))
	const added = train('6', {
		arrives: at('19:19', 25),
		departs: at('18:04', 25),
		number: '3524',
		travellers: [alex, sam]
	})
	const landed = {cancelled: [], served: [added.id]}
	const page = 'RV 3524 Alex Bianchi 3D Sam Rossi 3C'
	const card = Option.getOrThrow(sharedCard([{...landed, texts: [page, page]}], [LATER, added], at('08:00', 22)))
	assert.deepStrictEqual([card.lead.value, Array.map(card.legs, Struct.get('id'))], ['In 3 days', [added.id]])
	assert.deepStrictEqual(card.legs[0]?.tiles, [
		{code: Option.some('1'), count: Option.none(), seat: Option.some('3C')},
		{code: Option.some('0'), count: Option.none(), seat: Option.some('3D')}
	])
	// One ticket each, shared together, is one trip with both codes.
	const both = Option.getOrThrow(
		sharedCard(
			Array.map(['RV 3524 Alex Bianchi 3D', 'RV 3524 Sam Rossi 3C'], text => ({...landed, texts: [text]})),
			[LATER, added],
			at('08:00', 22)
		)
	)
	assert.deepStrictEqual(Array.map(both.legs, Struct.get('tiles')), [
		[
			{code: Option.some('1'), count: Option.none(), seat: Option.some('3C')},
			{code: Option.some('0'), count: Option.none(), seat: Option.some('3D')}
		]
	])
	// With no seat to tell them apart, two codes are counted.
	const unseated = train('6', {
		arrives: at('19:19', 25),
		departs: at('18:04', 25),
		number: '3524',
		travellers: [
			seated(Option.none(), Option.none(), Option.some('Alex Bianchi')),
			seated(Option.none(), Option.none(), Option.some('Sam Rossi'))
		]
	})
	const counted = sharedCard(
		[{...landed, texts: ['RV 3524 Alex Bianchi', 'RV 3524 Sam Rossi']}],
		[LATER, unseated],
		at('08:00', 22)
	)
	assert.deepStrictEqual(
		Option.map(counted, shared => Array.map(shared.legs[0]?.tiles ?? [], Struct.pick(['count', 'seat']))),
		Option.some([
			{count: Option.some('1 of 2'), seat: Option.none()},
			{count: Option.some('2 of 2'), seat: Option.none()}
		])
	)
	// Sam's new ticket for the day after, shared beside Alex's: a trip each, and neither code under the other's name.
	const later = train('7', {arrives: at('19:19', 26), departs: at('18:04', 26), number: '3526', travellers: [sam]})
	const alone = train('6', {arrives: at('19:19', 25), departs: at('18:04', 25), number: '3524', travellers: [alex]})
	const rebooked = Option.getOrThrow(
		sharedCard(
			[
				{cancelled: [], served: [later.id], texts: ['Sam Rossi 3C']},
				{cancelled: [], served: [alone.id], texts: ['Alex Bianchi 3D']}
			],
			[alone, later],
			at('08:00', 22)
		)
	)
	assert.deepStrictEqual(
		Array.map(rebooked.legs, leg => [leg.id, Array.map(leg.tiles, Struct.get('code'))]),
		[
			[alone.id, [Option.some('1')]],
			[later.id, [Option.some('0')]]
		]
	)
	// One ticket that cancels its train and books another shows the day it is now good for.
	const moved = Option.getOrThrow(
		sharedCard([{cancelled: [alone.id], served: [alone.id, later.id], texts: []}], [alone, later], at('08:00', 22))
	)
	assert.deepStrictEqual(Array.map(moved.legs, Struct.get('id')), [later.id])
})
