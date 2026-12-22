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

function seats(codes: ReturnType<typeof boardingCodes>) {
	return Array.map(codes, found => [
		found.src,
		pipe(found.traveller, Option.flatMap(Struct.get('seat')), Option.getOrElse(Function.constant('everyone')))
	])
}

it('gives each of two travellers their own code by the names beside the codes, whatever order they are booked in', () => {
	const page = 'Scratch Rail FR 9737 Alex Bianchi Posto 7C Sam Rossi Posto 7B'
	assert.deepStrictEqual(seats(boardingCodes([{codes: [code('a', page), code('b', page)], served: [FIRST]}], FIRST)), [
		['b', '7B'],
		['a', '7C']
	])
	const codes = [code('a', 'FR 9737 BIANCHI ALEX'), code('b', 'FR 9737 ROSSI SAM')]
	assert.deepStrictEqual(seats(boardingCodes([{codes, served: [FIRST]}], FIRST)), [
		['b', '7B'],
		['a', '7C']
	])
})

it('names nobody on codes a ticket prints without a name, and gives the last code to the last traveller', () => {
	assert.deepStrictEqual(seats(boardingCodes([{codes: [code('a'), code('b')], served: [FIRST]}], FIRST)), [
		['a', 'everyone'],
		['b', 'everyone']
	])
	assert.deepStrictEqual(
		seats(boardingCodes([{codes: [code('a', 'Alex Bianchi'), code('b', 'page 2')], served: [FIRST]}], FIRST)),
		[
			['b', '7B'],
			['a', '7C']
		]
	)
})

it('tells two of one family apart by their whole names', () => {
	const family = train('1', '9737', [seated('Sam Rossi', '7B'), seated('Alex Rossi', '7C')])
	const codes = [code('a', 'Alex Rossi'), code('b', 'Sam Rossi')]
	assert.deepStrictEqual(seats(boardingCodes([{codes, served: [family]}], family)), [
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
	assert.deepStrictEqual(seats(boardingCodes(tickets, FIRST)), [
		['a', '7B'],
		['b', '7C']
	])
	assert.deepStrictEqual(seats(boardingCodes(tickets, SECOND)), [
		['c', '7B'],
		['d', '7C']
	])
})

it('shows each traveller’s one through code on every train, and one shared code for everyone', () => {
	assert.deepStrictEqual(
		seats(
			boardingCodes([{codes: [code('a', 'Sam Rossi'), code('b', 'Alex Bianchi')], served: [FIRST, SECOND]}], SECOND)
		),
		[
			['a', '7B'],
			['b', '7C']
		]
	)
	assert.deepStrictEqual(seats(boardingCodes([{codes: [code('a')], served: [FIRST]}], FIRST)), [['a', 'everyone']])
})

it('puts one ticket each together, and leaves out a traveller who cancelled', () => {
	const each = [
		{codes: [code('a', 'Sam Rossi')], served: [FIRST]},
		{codes: [code('b', 'Alex Bianchi')], served: [FIRST]}
	]
	assert.deepStrictEqual(seats(boardingCodes(each, FIRST)), [
		['a', '7B'],
		['b', '7C']
	])
	const alone = train('1', '9737', [seated('Sam Rossi', '7B', 'cancelled'), ALEX])
	assert.deepStrictEqual(seats(boardingCodes([{codes: [code('b')], served: [alone]}], alone)), [['b', '7C']])
})

it('never shows the code of a traveller who cancelled as another’s', () => {
	const alone = train('1', '9737', [seated('Sam Rossi', '7B', 'cancelled'), ALEX])
	const each = [
		{codes: [code('a', 'Sam Rossi')], served: [alone]},
		{codes: [code('b', 'Alex Bianchi')], served: [alone]}
	]
	assert.deepStrictEqual(seats(boardingCodes(each, alone)), [['b', '7C']])
	assert.deepStrictEqual(boardingCodes(Array.take(each, 1), alone), [])
	const through = [{codes: [code('a', 'Sam Rossi'), code('b', 'Alex Bianchi')], served: [alone, SECOND]}]
	assert.deepStrictEqual(seats(boardingCodes(through, alone)), [['b', '7C']])
	const blank = [
		{codes: [code('a')], served: [alone]},
		{codes: [code('b')], served: [alone]}
	]
	assert.deepStrictEqual(boardingCodes(blank, alone), [])
	// One page without a name beside Alex's own: only the named one is sure, whichever was shared first.
	const half = [
		{codes: [code('a')], served: [alone]},
		{codes: [code('b', 'Alex Bianchi')], served: [alone]}
	]
	assert.deepStrictEqual(seats(boardingCodes(half, alone)), [['b', '7C']])
	assert.deepStrictEqual(seats(boardingCodes(Array.reverse(half), alone)), [['b', '7C']])
})

it('never guesses when the codes match neither the travellers nor the trains', () => {
	const codes = [code('a'), code('b'), code('c'), code('d')]
	assert.deepStrictEqual(boardingCodes([{codes, served: [FIRST, SECOND]}], FIRST), [])
	assert.deepStrictEqual(boardingCodes([{codes: Array.take(codes, 3), served: [FIRST]}], FIRST), [])
})
