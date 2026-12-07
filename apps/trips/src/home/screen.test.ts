import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, String} from 'effect'

import {homeOf} from './screen.ts'

import {Flight, FlightId, Place, PlaceCode, TravelTime, Traveller} from '#flights/contract.ts'

const ZURICH = Schema.decodeSync(Place)({city: 'Zurich', code: 'ZRH', name: 'Zurich', timeZone: 'Europe/Zurich'})
const ROME = Schema.decodeSync(Place)({city: 'Rome', code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'})

function at(day: number, time: string) {
	return DateTime.makeUnsafe(`2026-12-${String.padStart(`${day}`, 2, '0')}T${time}:00Z`)
}

const SEATED = Traveller.make({
	boardingGroup: Option.none(),
	boardingPass: true,
	confirmation: Option.none(),
	name: Option.none(),
	seat: Option.some('14A'),
	status: 'confirmed',
	ticket: Option.none()
})

function flight(id: string, route: {from: Place; to: Place}, departs: DateTime.Utc, travellers: readonly Traveller[]) {
	return Flight.make({
		airline: 'Swiss',
		airlineCode: 'LX',
		arrives: DateTime.add(departs, {minutes: 95}),
		boardingAt: Option.none(),
		departs,
		from: route.from,
		id: FlightId.make(id),
		live: Option.none(),
		mode: 'flight',
		number: '1726',
		to: route.to,
		travellers
	})
}

const NOW = at(4, '15:33')
const NEXT = flight('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ZURICH, to: ROME}, at(4, '17:20'), [SEATED])
const LATER = flight('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ROME, to: ZURICH}, at(7, '08:05'), [])
const CANCELLED = flight('44444444-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ZURICH, to: ROME}, at(6, '16:10'), [
	Traveller.make({...SEATED, status: 'cancelled'})
])
const GONE = flight('33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ZURICH, to: ROME}, at(1, '08:05'), [])
const TRAVEL = [TravelTime.make({airport: PlaceCode.make('ZRH'), minutes: 40})]

function nextAt(minutesBefore: number) {
	return homeOf([NEXT], DateTime.add(NEXT.departs, {minutes: -minutesBefore}), {privateDetails: true}, [])
}

it('lists the coming day step by step, the next one current, then the legs after it and those of the last thirty days', () => {
	const home = homeOf([GONE, LATER, NEXT], NOW, {privateDetails: true}, TRAVEL)
	assert.deepStrictEqual(
		Array.map(home.day ?? [], row => [row.time, row.glyph, row.text, row.current]),
		[
			['16:40', 'car.fill', 'Leave · 40 min drive', true],
			['17:20', 'checkmark.shield.fill', 'At Zurich', false],
			['17:50', 'door.left.hand.open', 'Boards · 14A', false],
			['18:20', 'airplane.departure', 'LX 1726 to Rome', false],
			['19:55', 'airplane.arrival', 'Fiumicino', false]
		]
	)
	assert.deepStrictEqual(
		Array.map(home.later, row => [row.route, row.date, row.clock, row.line]),
		[['FCO → ZRH', '7 Dec', '09:05', 'LX 1726']]
	)
	assert.deepStrictEqual(
		Array.map(home.past, row => [row.route, row.date]),
		[['ZRH → FCO', '1 Dec']]
	)
})

it('keeps a cancelled leg listed as cancelled', () => {
	const home = homeOf([CANCELLED, NEXT, LATER], NOW, {privateDetails: true}, [])
	assert.strictEqual(home.next?.id, NEXT.id)
	assert.deepStrictEqual(
		Array.map(home.later, row => [row.id, row.date]),
		[
			[CANCELLED.id, 'Cancelled'],
			[LATER.id, '7 Dec']
		]
	)
})

it('keeps hidden details off the next leg, and an empty board empty', () => {
	assert.strictEqual(homeOf([NEXT], NOW, {privateDetails: false}, []).next?.seat, undefined)
	assert.deepStrictEqual(homeOf([], NOW, {privateDetails: true}, []), {
		day: undefined,
		fill: 0,
		later: [],
		next: undefined,
		past: []
	})
})

function stepAt(now: string, saved: readonly TravelTime[]) {
	const step = homeOf([NEXT], at(4, now), {privateDetails: true}, saved).next?.step
	return [step?.label, step?.value]
}

it('heads the web with the way to the airport until he is there, then boarding', () => {
	assert.deepStrictEqual(stepAt('15:33', TRAVEL), ['Leave · 40 min drive', '16:40'])
	assert.deepStrictEqual(stepAt('15:33', []), ['At Zurich', '17:20'])
	assert.deepStrictEqual(stepAt('15:50', TRAVEL), ['At Zurich', '17:20'])
	assert.deepStrictEqual(stepAt('16:30', TRAVEL), ['Boards', '17:50'])
})

it('fills the ring as the first departure nears', () => {
	const fills = Array.map([3000, 600, 5, 0], minutes => nextAt(minutes).fill)
	assert.isTrue(Array.every(fills, (fill, index) => index === 0 || (fills[index - 1] ?? 0) <= fill))
	assert.strictEqual(nextAt(0).fill, 1)
	assert.strictEqual(nextAt(60 * 24 * 9).fill, 0)
})
