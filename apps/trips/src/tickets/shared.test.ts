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

it('names nobody on codes a ticket prints without a name, and gives the last code to the last traveller', () => {
	assert.deepStrictEqual(seats(codesOf([{codes: [code('a'), code('b')], served: [FIRST]}], FIRST)), [
		['a', 'everyone'],
		['b', 'everyone']
	])
	assert.deepStrictEqual(
		seats(codesOf([{codes: [code('a', 'Alex Bianchi'), code('b', 'page 2')], served: [FIRST]}], FIRST)),
		[
			['b', '7B'],
			['a', '7C']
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
	assert.deepStrictEqual(seats(codesOf([before], alone)), [['b', '7C']])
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
	// One name inside another, on one page.
	const longer = train('1', '9737', [one, seated('Alex Kim Lee', '14B')])
	const pages = [{codes: [code('b', 'Alex Kim Lee Alex Kim'), code('a', 'Alex Kim Lee Alex Kim')], served: [longer]}]
	assert.deepStrictEqual(seats(codesOf(pages, longer)), [
		['b', 'everyone'],
		['a', 'everyone']
	])
})

it('never shows the old code of a traveller who moved to another train as another’s', () => {
	const left = train('1', '9737', [ALEX])
	const board = [train('2', '3522', [SAM])]
	const old = {codes: [code('a', 'Sam Rossi')], served: [left]}
	const hers = {codes: [code('b', 'Alex Bianchi')], served: [left]}
	const both = {codes: [code('c', 'Sam Rossi Alex Bianchi')], served: [left]}
	assert.deepStrictEqual(codesOf([old], left, board), [])
	assert.deepStrictEqual(seats(codesOf([old, hers], left, board)), [['b', '7C']])
	assert.deepStrictEqual(seats(codesOf([both, hers], left, board)), [['b', '7C']])
	assert.deepStrictEqual(codesOf([both, {...both, codes: [code('d', 'Alex Bianchi Sam Rossi')]}], left, board), [])
	// Sam cancelled the train they moved to, or somebody nameless cancelled here: still Sam's code.
	const cancelled = [train('2', '3522', [seated('Sam Rossi', '9A', 'cancelled')])]
	assert.deepStrictEqual(codesOf([old], left, cancelled), [])
	const nameless = Traveller.make({
		...Struct.pick(ALEX, Struct.keys(Traveller.fields)),
		name: Option.none(),
		status: 'cancelled'
	})
	assert.deepStrictEqual(codesOf([old], train('1', '9737', [nameless, ALEX]), board), [])
	// Sam may only have paid for it, so alone it is still Alex's.
	assert.deepStrictEqual(seats(codesOf([both], left, board)), [['c', '7C']])
})

it('never guesses when the codes match neither the travellers nor the trains', () => {
	const codes = [code('a'), code('b'), code('c'), code('d')]
	assert.deepStrictEqual(codesOf([{codes, served: [FIRST, SECOND]}], FIRST), [])
	assert.deepStrictEqual(codesOf([{codes: Array.take(codes, 3), served: [FIRST]}], FIRST), [])
})
