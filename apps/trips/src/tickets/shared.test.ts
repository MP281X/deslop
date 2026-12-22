import {assert, it} from '@effect/vitest'

import {Array, DateTime, Function, Option, Schema, Struct, pipe} from 'effect'

import {boardingCodes} from './shared.ts'

import {Flight, FlightId, Place, Traveller} from '#flights/contract.ts'

const MILANO = Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: 'Milano Centrale', timeZone: 'UTC'})
const VERONA = Schema.decodeSync(Place)({city: 'Verona', code: 'VR', name: 'Verona Porta Nuova', timeZone: 'UTC'})

function seated(name: string, seat: string, status: Traveller['status'] = 'confirmed') {
	return Traveller.make({
		boardingGroup: Option.none(),
		boardingPass: false,
		coach: Option.some('8'),
		confirmation: Option.none(),
		name: Option.some(name),
		seat: Option.some(seat),
		status,
		ticket: Option.none()
	})
}

const SAM = seated('Sam Rossi', '7B')
const ALEX = seated('Alex Bianchi', '7C')

function train(id: string, number: string, travellers: readonly Traveller[] = [SAM, ALEX]) {
	return Flight.make({
		airline: 'Trenitalia',
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe('2026-12-21T22:24:00Z'),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe('2026-12-21T21:10:00Z'),
		from: MILANO,
		id: FlightId.make(`00000000-0000-4000-8000-00000000000${id}`),
		live: Option.none(),
		mode: 'train',
		number,
		to: VERONA,
		travellers
	})
}

const FIRST = train('1', '9737')
const SECOND = train('2', '3522')

function code(src: string, text = '') {
	return {src, text}
}

function codesOf(tickets: Parameters<typeof boardingCodes>[0], flight: Flight, board: readonly Flight[] = []) {
	return boardingCodes(tickets, flight, [flight, ...board])
}

function seats(codes: ReturnType<typeof boardingCodes>) {
	return Array.map(codes, found => [
		found.src,
		pipe(found.traveller, Option.flatMap(Struct.get('seat')), Option.getOrElse(Function.constant('everyone')))
	])
}

it('gives each of two travellers their own code by the names beside the codes, whatever order they are booked in', () => {
	const page = 'Scratch Rail FR 9737 Alex Bianchi Posto 7C Sam Rossi Posto 7B'
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a', page), code('b', page)], served: [FIRST]}], FIRST)), [
		['b', '7B'],
		['a', '7C']
	])
	const codes = [code('a', 'FR 9737 BIANCHI ALEX'), code('b', 'FR 9737 ROSSI SAM')]
	assert.deepStrictEqual(seats(codesOf([{codes, served: [FIRST]}], FIRST)), [
		['b', '7B'],
		['a', '7C']
	])
})

it('names nobody on codes a ticket prints without a name, and leaves the code nobody is named for to nobody', () => {
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a'), code('b')], served: [FIRST]}], FIRST)), [
		['a', 'everyone'],
		['b', 'everyone']
	])
	assert.deepStrictEqual(
		seats(codesOf([{codes: [code('a', 'Alex Bianchi'), code('b', 'page 2')], served: [FIRST]}], FIRST)),
		[
			['a', '7C'],
			['b', 'everyone']
		]
	)
})

it('tells two of one family apart by their whole names', () => {
	const family = train('1', '9737', [seated('Sam Rossi', '7B'), seated('Alex Rossi', '7C')])
	const codes = [code('a', 'Alex Rossi'), code('b', 'Sam Rossi')]
	assert.deepStrictEqual(seats(codesOf([{codes, served: [family]}], family)), [
		['b', '7B'],
		['a', '7C']
	])
})

it('splits one ticket for two trains by the number each page prints', () => {
	const tickets = [
		{
			codes: [
				code('a', 'FR 9737 Sam Rossi'),
				code('b', 'FR 9737 Alex Bianchi'),
				code('c', 'RV 3522 Sam Rossi'),
				code('d', 'RV 3522 Alex Bianchi')
			],
			served: [FIRST, SECOND]
		}
	]
	assert.deepStrictEqual(seats(codesOf(tickets, FIRST)), [
		['a', '7B'],
		['b', '7C']
	])
	assert.deepStrictEqual(seats(codesOf(tickets, SECOND)), [
		['c', '7B'],
		['d', '7C']
	])
})

it('shows each traveller’s one through code on every train, and one shared code for everyone', () => {
	assert.deepStrictEqual(
		seats(codesOf([{codes: [code('a', 'Sam Rossi'), code('b', 'Alex Bianchi')], served: [FIRST, SECOND]}], SECOND)),
		[
			['a', '7B'],
			['b', '7C']
		]
	)
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a')], served: [FIRST]}], FIRST)), [['a', 'everyone']])
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a', 'Sam Rossi')], served: [FIRST]}], FIRST)), [['a', '7B']])
})

it('puts one ticket each together, and leaves out a traveller who cancelled', () => {
	const each = [
		{codes: [code('a', 'Sam Rossi')], served: [FIRST]},
		{codes: [code('b', 'Alex Bianchi')], served: [FIRST]}
	]
	assert.deepStrictEqual(seats(codesOf(each, FIRST)), [
		['a', '7B'],
		['b', '7C']
	])
	const alone = train('1', '9737', [seated('Sam Rossi', '7B', 'cancelled'), ALEX])
	assert.deepStrictEqual(seats(codesOf([{codes: [code('b')], served: [alone]}], alone)), [['b', '7C']])
})

it('takes a second pass of one traveller for no one else’s', () => {
	const passes = [
		{codes: [code('a', 'Alex Bianchi seat 7C')], served: [FIRST]},
		{codes: [code('b', 'Seat 7C Alex Bianchi')], served: [FIRST]}
	]
	assert.deepStrictEqual(seats(codesOf(passes, FIRST)), [['a', '7C']])
	assert.deepStrictEqual(
		seats(
			codesOf(
				[
					{codes: [code('a', 'Alex Bianchi')], served: [FIRST]},
					{codes: [code('b', 'Seat 7C')], served: [FIRST]}
				],
				FIRST
			)
		),
		[
			['a', '7C'],
			['b', 'everyone']
		]
	)
})

it('shows no code from a page that prints the seat or the ticket number of someone gone', () => {
	const beside = train('1', '9737', [seated('Sam Rossi', '7B', 'cancelled'), ALEX])
	assert.deepStrictEqual(
		codesOf([{codes: [code('a', 'Paid by Alex Bianchi / Seat 07B')], served: [beside]}], beside),
		[]
	)
	const left = train('1', '9737', [ALEX])
	const board = [
		train('2', '3522', [
			Traveller.make({
				...Struct.pick(seated('Sam Rossi', '7C'), Struct.keys(Traveller.fields)),
				ticket: Option.some('125-0001234567')
			})
		])
	]
	assert.deepStrictEqual(
		codesOf([{codes: [code('a', 'Paid by Alex Bianchi / Ticket 125 0001234567')], served: [left]}], left, board),
		[]
	)
	// A seat on another train is no trace of anyone here.
	assert.deepStrictEqual(seats(codesOf([{codes: [code('b', 'Alex Bianchi 7C')], served: [left]}], left, board)), [
		['b', '7C']
	])
})

it('reads the seat of a train saved with its coach in the seat', () => {
	const older = train(
		'1',
		'9737',
		Array.map([seated('Sam Rossi', '8 7B'), seated('Alex Bianchi', '8 7C')], traveller =>
			Traveller.make({...Struct.pick(traveller, Struct.keys(Traveller.fields)), coach: Option.none()})
		)
	)
	const page = 'Alex Bianchi, Sam Rossi / Coach 8 Seat 7B / Coach 8 Seat 7C'
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a', page), code('b', page)], served: [older]}], older)), [
		['a', 'everyone'],
		['b', 'everyone']
	])
})

it('takes the minutes of a time for no seat', () => {
	const plain = train('1', '9737', [seated('Sam Rossi', '45'), seated('Alex Bianchi', '46')])
	const page = 'Partenza 21:46 / Sam Rossi Posto 45 / Alex Bianchi Posto 46'
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a', page), code('b', page)], served: [plain]}], plain)), [
		['a', '45'],
		['b', '46']
	])
	const turned = 'Alex Bianchi 46, Sam Rossi 45 / Coach 8 - 45 / Coach 8 - 46'
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a', turned), code('b', turned)], served: [plain]}], plain)), [
		['a', 'everyone'],
		['b', 'everyone']
	])
})

it('never shows the code of a traveller who cancelled as another’s', () => {
	const alone = train('1', '9737', [seated('Sam Rossi', '7B', 'cancelled'), ALEX])
	const each = [
		{codes: [code('a', 'Sam Rossi')], served: [alone]},
		{codes: [code('b', 'Alex Bianchi')], served: [alone]}
	]
	assert.deepStrictEqual(seats(codesOf(each, alone)), [['b', '7C']])
	assert.deepStrictEqual(codesOf(Array.take(each, 1), alone), [])
	const through = [{codes: [code('a', 'Sam Rossi'), code('b', 'Alex Bianchi')], served: [alone, SECOND]}]
	assert.deepStrictEqual(seats(codesOf(through, alone)), [['b', '7C']])
	const group = [
		code('s', 'Alex Bianchi 7C, Sam Rossi 7B / Seat 7B / Seat 7C'),
		code('b', 'Alex Bianchi 7C, Sam Rossi 7B / Seat 7B / Seat 7C')
	]
	assert.deepStrictEqual(codesOf([{codes: group, served: [alone]}], alone), [])
	const blank = [
		{codes: [code('a')], served: [alone]},
		{codes: [code('b')], served: [alone]}
	]
	assert.deepStrictEqual(codesOf(blank, alone), [])
	// One page without a name beside Alex's own: only the named one is sure, whichever was shared first.
	const half = [
		{codes: [code('a')], served: [alone]},
		{codes: [code('b', 'Alex Bianchi')], served: [alone]}
	]
	assert.deepStrictEqual(seats(codesOf(half, alone)), [['b', '7C']])
	assert.deepStrictEqual(seats(codesOf(Array.reverse(half), alone)), [['b', '7C']])
	// A page naming them both beside one code says nothing, so it never wins over Alex's own.
	const pair = [
		{codes: [code('a', 'Sam Rossi Alex Bianchi')], served: [alone]},
		{codes: [code('b', 'Alex Bianchi')], served: [alone]}
	]
	assert.deepStrictEqual(seats(codesOf(pair, alone)), [['b', '7C']])
	assert.deepStrictEqual(seats(codesOf(Array.reverse(pair), alone)), [['b', '7C']])
	assert.deepStrictEqual(codesOf(Array.take(pair, 1), alone), [])
	// Of two codes of Alex's own, the one from the ticket naming Alex alone.
	const page = 'Sam Rossi Alex Bianchi'
	const before = {codes: [code('a', page), code('b', page)], served: [alone]}
	const newer = {codes: [code('c', 'Alex Bianchi')], served: [alone]}
	assert.deepStrictEqual(codesOf([before], alone), [])
	assert.deepStrictEqual(seats(codesOf([before, newer], alone)), [['c', '7C']])
	assert.deepStrictEqual(seats(codesOf([newer, before], alone)), [['c', '7C']])
})

it('never tells two travellers of one name apart by it', () => {
	const [one, other] = [seated('Alex Kim', '14A'), seated('Alex Kim', '14B')]
	const both = train('1', '9737', [one, other])
	const page = 'Alex Kim 14B Alex Kim 14A'
	const together = [{codes: [code('b', page), code('a', page)], served: [both]}]
	assert.deepStrictEqual(seats(codesOf(together, both)), [
		['b', 'everyone'],
		['a', 'everyone']
	])
	const alone = train('1', '9737', [one, seated('Alex Kim', '14B', 'cancelled')])
	const each = [
		{codes: [code('b', 'Alex Kim 14B')], served: [alone]},
		{codes: [code('a', 'Alex Kim 14A')], served: [alone]}
	]
	assert.deepStrictEqual(codesOf(each, alone), [])
	assert.deepStrictEqual(codesOf(Array.take(each, 1), alone), [])
	assert.deepStrictEqual(codesOf(together, alone), [])
})

it('tells nobody by a name inside a longer one, or by two that share their words', () => {
	const [anna, maria] = [seated('Anna Rossi', '14A'), seated('Maria Anna Rossi', '14B')]
	const both = train('1', '9737', [anna, maria])
	const each = [
		{codes: [code('b', 'Maria Anna Rossi 14B')], served: [both]},
		{codes: [code('a', 'Anna Rossi 14A')], served: [both]}
	]
	assert.deepStrictEqual(seats(codesOf(each, both)), [
		['a', '14A'],
		['b', 'everyone']
	])
	const alone = train('1', '9737', [anna, seated('Maria Anna Rossi', '14B', 'cancelled')])
	const page = 'Paid by Maria Anna Rossi / Anna Rossi 14A / Maria Anna Rossi 14B'
	assert.deepStrictEqual(codesOf([{codes: [code('a', page), code('b', page)], served: [alone]}], alone), [])
	// Two names side by side never join into the longer one.
	const other = train('1', '9737', [seated('Anna Rossi', '14A', 'cancelled'), seated('Anna Maria Rossi', '14B')])
	const joined = [{codes: [code('a', 'Paid by ROSSI ANNA MARIA / ROSSI ANNA seat 14A')], served: [other]}]
	assert.deepStrictEqual(codesOf(joined, other), [])
	// Moved to another train instead, whichever of the two names is the longer.
	const [left, right] = [train('1', '9737', [anna]), train('2', '3522', [maria])]
	assert.deepStrictEqual(codesOf([{codes: [code('b', 'Maria Anna Rossi')], served: [left]}], left, [right]), [])
	assert.deepStrictEqual(codesOf([{codes: [code('a', 'Anna Rossi')], served: [right]}], right, [left]), [])
	assert.deepStrictEqual(codesOf([{codes: [code('b', 'Maria Anna Rossi')], served: [right]}], right, [left]), [])
	// A buyer beside a traveller who cancelled reads as the one still riding.
	const beside = train('1', '9737', [seated('Anna Maria Rossi', '1A'), seated('Maria Bianchi', '2A', 'cancelled')])
	const paid = [{codes: [code('a', 'Paid by Rossi Anna / Maria Bianchi seat 2A')], served: [beside]}]
	assert.deepStrictEqual(codesOf(paid, beside), [])
	const short = train('1', '9737', [seated('Maria Rossi', '1A')])
	const list = [{codes: [code('a', 'Passengers Maria Rossi, Anna Maria Rossi / Anna Maria Rossi 2A')], served: [short]}]
	assert.deepStrictEqual(codesOf(list, short, [train('2', '3522', [seated('Anna Maria Rossi', '2A')])]), [])
})

function printed(page: string) {
	return seats(codesOf([{codes: [code('a', page), code('b', page)], served: [FIRST]}], FIRST))
}

it('tells the codes of one page apart only by names printed once, each before its own labels', () => {
	const untold = [
		['a', 'everyone'],
		['b', 'everyone']
	]
	assert.deepStrictEqual(printed('Paid by Sam Rossi / Alex Bianchi 7C / Sam Rossi 7B'), untold)
	// Seats out of turn say the codes may be too, while the minutes of a time are no seat.
	assert.deepStrictEqual(printed('Alex Bianchi 7C, Sam Rossi 7B / Seat 7B / Seat 7C'), untold)
	// A platform with a seat's number never sets the order.
	assert.deepStrictEqual(printed('Platform 7C / Sam Rossi 7B / Alex Bianchi 7C / Platform 7B'), untold)
	assert.deepStrictEqual(printed('Alex Bianchi, Sam Rossi / Alex Bianchi 7C / Sam Rossi 7B'), untold)
	assert.deepStrictEqual(printed('Paid by Alex Bianchi / Sam Rossi 7B / Alex Bianchi 7C / Lead Sam Rossi'), untold)
	assert.deepStrictEqual(printed('Alex Bianchi 7C, Sam Rossi 7B / Seat 07B / Seat 07C'), untold)
	assert.deepStrictEqual(printed('Alex Bianchi 7C / Sam Rossi 7B'), [
		['b', '7B'],
		['a', '7C']
	])
	// Nor do the ticket numbers beside the codes, in one part or two.
	const numbered = train(
		'1',
		'9737',
		Array.map([SAM, ALEX], (traveller, index) =>
			Traveller.make({
				...Struct.pick(traveller, Struct.keys(Traveller.fields)),
				ticket: Option.some(`125-000123456${index}`)
			})
		)
	)
	const page = 'Sam Rossi, Alex Bianchi / Ticket 125-0001234561 / Ticket 125 0001 234560'
	assert.deepStrictEqual(
		seats(codesOf([{codes: [code('a', page), code('b', page)], served: [numbered]}], numbered)),
		untold
	)
})

it('never shows the old code of a traveller who moved to another train as another’s', () => {
	const left = train('1', '9737', [ALEX])
	const board = [train('2', '3522', [SAM])]
	const old = {codes: [code('a', 'Sam Rossi')], served: [left]}
	const hers = {codes: [code('b', 'Alex Bianchi')], served: [left]}
	const both = {codes: [code('c', 'Paid by Sam Rossi / Alex Bianchi 7C')], served: [left]}
	assert.deepStrictEqual(codesOf([old], left, board), [])
	assert.deepStrictEqual(seats(codesOf([old, hers], left, board)), [['b', '7C']])
	assert.deepStrictEqual(seats(codesOf([both, hers], left, board)), [['b', '7C']])
	// Sam cancelled the train they moved to, or somebody nameless cancelled here: still Sam's code.
	const cancelled = [train('2', '3522', [seated('Sam Rossi', '9A', 'cancelled')])]
	assert.deepStrictEqual(codesOf([old], left, cancelled), [])
	const nameless = Traveller.make({
		...Struct.pick(ALEX, Struct.keys(Traveller.fields)),
		name: Option.none(),
		status: 'cancelled'
	})
	assert.deepStrictEqual(codesOf([old], train('1', '9737', [nameless, ALEX]), board), [])
	// Whoever's seat it prints: Sam may have paid for it or left it behind.
	assert.deepStrictEqual(codesOf([both], left, board), [])
	const list = [code('c', 'Passengers Sam Rossi 7B, Alex Bianchi 7C / Boarding pass 7B')]
	assert.deepStrictEqual(codesOf([{...both, codes: list}], left, board), [])
	assert.deepStrictEqual(seats(codesOf([{...both, codes: list}, hers], left, board)), [['b', '7C']])
	// A page that names nobody riding may be Sam's under another spelling, whatever seat it prints.
	assert.deepStrictEqual(codesOf([{...both, codes: [code('c', 'S. Rosi 7B')]}], left, board), [])
	assert.deepStrictEqual(codesOf([{...both, codes: [code('c', 'Coach 9 Seat 7C')]}], left, board), [])
	// Somebody booked without a name shows what their own page prints, and never Sam's.
	const blank = Traveller.make({...Struct.pick(ALEX, Struct.keys(Traveller.fields)), name: Option.none()})
	const unnamed = train('1', '9737', [blank])
	assert.deepStrictEqual(codesOf([{...old, served: [unnamed]}], unnamed, board), [])
	const plain = {codes: [code('c', 'FR 9737 one adult 7C')], served: [unnamed]}
	assert.deepStrictEqual(seats(codesOf([plain], unnamed, board)), [['c', '7C']])
	assert.deepStrictEqual(codesOf([{...plain, codes: [code('c', 'FR 9737 Seat 9A')]}], unnamed, board), [])
	// Nor does the page of somebody unnamed who moved pass to Alex, who is named.
	const silent = {codes: [code('c', 'RV 9737 Coach 8 Seat 3A Ticket 1250000000003')], served: [left]}
	assert.deepStrictEqual(codesOf([silent], left, [train('2', '3522', [blank])]), [])
	const two = train('1', '9737', [SAM, blank])
	const bought = {codes: [code('c', 'Paid by Sam Rossi / one adult 7C')], served: [two]}
	assert.deepStrictEqual(seats(codesOf([bought], two)), [['c', 'everyone']])
	const beside = train('1', '9737', [blank, seated('Sam Rossi', '2A', 'cancelled')])
	assert.deepStrictEqual(codesOf([{...plain, served: [beside]}], beside), [])
})

it('reads a name as the booking does, without accents or titles', () => {
	const jose = train('1', '9737', [seated('José García', '2A', 'cancelled'), ALEX])
	assert.deepStrictEqual(codesOf([{codes: [code('a', 'JOSE GARCIA seat 2A')], served: [jose]}], jose), [])
	const left = train('1', '9737', [ALEX])
	const board = [train('2', '3522', [seated('José García', '9A')])]
	assert.deepStrictEqual(codesOf([{codes: [code('a', 'GARCIA/JOSE MR 2A')], served: [left]}], left, board), [])
	const riding = train('1', '9737', [seated('José García', '2A'), ALEX])
	const codes = [code('a', 'BIANCHI/ALEX MR 7C'), code('b', 'GARCIA/JOSE MR 2A')]
	assert.deepStrictEqual(seats(codesOf([{codes, served: [riding]}], riding)), [
		['b', '2A'],
		['a', '7C']
	])
})

it('never guesses when the codes match neither the travellers nor the trains', () => {
	const codes = [code('a'), code('b'), code('c'), code('d')]
	assert.deepStrictEqual(codesOf([{codes, served: [FIRST, SECOND]}], FIRST), [])
	assert.deepStrictEqual(codesOf([{codes: Array.take(codes, 3), served: [FIRST]}], FIRST), [])
})
