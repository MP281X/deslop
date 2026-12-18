import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct} from 'effect'

import {nextTrainOf, rowOf, sectionLine, shownDays} from './screen.ts'

import {Flight, FlightId, FlightTracking, Place, Traveller} from '#flights/contract.ts'
import {itinerary, lateWords} from '#itinerary/screen.ts'

function at(time: string, day = 23) {
	return DateTime.makeUnsafe(`2026-11-${day}T${time}:00Z`)
}

const NOW = at('07:00')

const UDINE = Schema.decodeSync(Place)({city: 'Udine', code: 'UD', name: 'Udine', timeZone: 'UTC'})
const MILANO = Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: 'Milano Centrale', timeZone: 'UTC'})

function seated(coach: Option.Option<string>, seat: Option.Option<string>) {
	return Traveller.make({
		boardingGroup: Option.none(),
		boardingPass: false,
		coach,
		confirmation: Option.none(),
		name: Option.none(),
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
		id: FlightId.make(`00000000-0000-4000-8000-00000000000${id}`),
		live: Option.fromUndefinedOr(options.live),
		mode: 'train',
		number: options.number,
		to: options.to ?? MILANO,
		travellers: options.travellers ?? []
	})
}

function report(encoded: Omit<typeof FlightTracking.Encoded, 'checkedAt'>) {
	return Schema.decodeSync(FlightTracking)({...encoded, checkedAt: DateTime.toEpochMillis(NOW)})
}

// On board since 06:16, booked into Milano at 10:16 and running a minute late, from platform 6 in coach 8, seat 7B.
const ON_BOARD = train('1', {
	arrives: at('10:16'),
	departs: at('06:16'),
	live: report({
		arrivalEstimated: DateTime.toEpochMillis(at('10:17')),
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

it('leads the home with the train under way: its times, the booked arrival struck beside the late one, and its platform, coach and seat', () => {
	const board = itinerary([ON_BOARD, LATER], NOW, [])
	const hero = Option.getOrThrow(nextTrainOf(board, NOW))
	assert.strictEqual(hero.id, ON_BOARD.id)
	assert.strictEqual(hero.heading, 'Today · Mon 23 Nov · Udine → Milano')
	assert.strictEqual(hero.service, 'R 9713 · Direct · 4\u00a0h\u00a001\u00a0min')
	assert.deepStrictEqual(Option.map(hero.state, Struct.get('text')), Option.some('On board'))
	assert.deepStrictEqual(
		Array.map(hero.times, time => [time.label, time.value, time.was, time.tone]),
		[
			['Departs', '06:16', Option.none(), Option.none()],
			['Arrives', '10:17', Option.some('10:16'), Option.some('warning')]
		]
	)
	assert.deepStrictEqual(hero.lateness, Option.some({state: Option.some('warning'), text: '1\u00a0min late'}))
	assert.strictEqual(hero.remaining, '3\u00a0h\u00a017\u00a0min to go')
	assert.isTrue(hero.progress > 0.18 && hero.progress < 0.19)
	assert.deepStrictEqual(
		Array.map(hero.tiles, tile => [tile.label, tile.value]),
		[
			['Platform', '6'],
			['Coach', '8'],
			['Seat', '7B']
		]
	)
})

it('keeps every tile in place before anything is known, so the card never moves when the platform is posted', () => {
	const board = itinerary([LATER], at('08:00', 25), [])
	const hero = Option.getOrThrow(nextTrainOf(board, at('08:00', 25)))
	assert.strictEqual(hero.progress, 0)
	assert.strictEqual(hero.remaining, 'Leaves in 9\u00a0h\u00a005\u00a0min')
	assert.strictEqual(
		Option.getOrThrow(nextTrainOf(itinerary([LATER], at('08:00', 22), []), at('08:00', 22))).remaining,
		'Leaves in 3 days'
	)
	assert.deepStrictEqual(hero.lateness, Option.none())
	assert.deepStrictEqual(
		Array.map(hero.tiles, tile => [tile.label, tile.value]),
		[
			['Platform', '—'],
			['Coach', '3'],
			['Seat', '12A']
		]
	)
})

it('draws each train as one row whose line leads with its state word and whose trailing figures are its departure and places', () => {
	const moved = train('3', {
		arrives: at('10:16'),
		departs: at('07:30'),
		live: report({departureGate: '9', previousGate: '4', state: 'scheduled'}),
		number: '2461',
		travellers: [seated(Option.none(), Option.none())]
	})
	// Booked at 07:20, now expected at 07:32.
	const delayed = train('4', {
		arrives: at('11:00'),
		departs: at('07:20'),
		live: report({departureEstimated: DateTime.toEpochMillis(at('07:32')), state: 'scheduled'}),
		number: '2462',
		travellers: [seated(Option.some('5'), Option.none())]
	})
	const rows = Array.flatMap(itinerary([moved, delayed, LATER], NOW, []).upcoming, day => Array.map(day.legs, rowOf))
	assert.deepStrictEqual(
		Array.map(rows, row => [row.title, row.line, row.time, row.places]),
		[
			['Udine → Milano', 'On time · R 2461 · Platform 4 → 9', '07:30', '—'],
			['Udine → Milano', '12\u00a0min late · R 2462', '07:32', 'Coach 5'],
			['Milano → Udine', 'R 9541', '17:05', 'Coach 3 · 12A']
		]
	)
	assert.deepStrictEqual(Option.map(rows[1]?.lead ?? Option.none(), Struct.get('state')), Option.some('warning'))
})

it('lists a section’s days, or searches upcoming and past alike', () => {
	const board = itinerary([ON_BOARD, LATER], at('12:00', 24), [])
	assert.deepStrictEqual(Array.map(shownDays(board, 'past', ''), Struct.get('id')), [ON_BOARD.id])
	assert.deepStrictEqual(Array.map(shownDays(board, 'upcoming', ''), Struct.get('id')), [LATER.id])
	assert.deepStrictEqual(Array.map(shownDays(board, 'upcoming', 'udine'), Struct.get('id')), [LATER.id, ON_BOARD.id])
	assert.deepStrictEqual(sectionLine(Option.some(board), at('12:00', 24))('upcoming'), {
		figure: Option.some('1'),
		summary: Option.some('17:05')
	})
	assert.deepStrictEqual(sectionLine(Option.some(board), at('12:00', 24))('past').summary, Option.none())
})
