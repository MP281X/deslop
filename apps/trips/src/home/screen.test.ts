import {assert, it} from '@effect/vitest'

import {Array, DateTime, Number, Option, Schema, String} from 'effect'
import type {Order} from 'effect'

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
		number: '1726',
		to: route.to,
		travellers
	})
}

const NOW = at(4, '15:33')
const NEXT = flight('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ZURICH, to: ROME}, at(4, '17:20'), [SEATED])
const LATER = flight('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ROME, to: ZURICH}, at(7, '08:05'), [])
const CANCELLED = flight('44444444-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ZURICH, to: ROME}, at(4, '16:10'), [
	Traveller.make({...SEATED, status: 'cancelled'})
])
const GONE = flight('33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f', {from: ZURICH, to: ROME}, at(1, '08:05'), [])

function nextAt(minutesBefore: number) {
	return homeOf([NEXT], DateTime.add(NEXT.departs, {minutes: -minutesBefore}), true, []).next
}

function rises(values: readonly number[], order: Order.Order<number>) {
	return Array.every(values, (value, index) => index === 0 || order(values[index - 1] ?? 0, value) <= 0)
}

it('puts the next flight first and the flights after it, soonest first, as days to go', () => {
	const home = homeOf([GONE, LATER, NEXT], NOW, true, [])
	assert.deepStrictEqual(
		[home.next?.departure.code, home.next?.arrival.code, home.next?.label, home.next?.seat, home.next?.gate],
		['ZRH', 'FCO', '1h 35m · LX 1726', '14A', undefined]
	)
	assert.deepStrictEqual(
		Array.map(home.later, row => [row.route, row.when, row.flight, row.left]),
		[['FCO → ZRH', 'Mon 7 Dec · 09:05', 'LX 1726', '3 days']]
	)
	assert.deepStrictEqual(
		Array.map(home.past, row => [row.route, row.left]),
		[['ZRH → FCO', '3 days ago']]
	)
})

it('shows the next flight still going and keeps a cancelled one listed as cancelled', () => {
	const home = homeOf([CANCELLED, NEXT, LATER], NOW, true, [])
	assert.strictEqual(home.next?.id, NEXT.id)
	assert.deepStrictEqual(
		Array.map(home.later, row => [row.id, row.left]),
		[
			[CANCELLED.id, 'Cancelled'],
			[LATER.id, '3 days']
		]
	)
})

it('keeps hidden details off the next flight, and an empty board empty', () => {
	assert.strictEqual(homeOf([NEXT], NOW, false, []).next?.seat, undefined)
	assert.deepStrictEqual(homeOf([], NOW, true, []), {later: [], next: undefined, past: []})
})

function stepAt(now: string, saved: readonly TravelTime[]) {
	const fact = homeOf([NEXT], at(4, now), true, saved).next?.step
	return [fact?.label, fact?.symbol, fact?.value]
}

it('shows the way to the airport as the third fact until he is there, then the walk to boarding', () => {
	const travel = [TravelTime.make({airport: PlaceCode.make('ZRH'), minutes: 40})]
	assert.deepStrictEqual(stepAt('15:33', travel), ['Leave by', 'car.fill', '16:40'])
	assert.deepStrictEqual(stepAt('15:33', []), ['Airport by', 'car.fill', '17:20'])
	assert.deepStrictEqual(stepAt('15:50', travel), ['Airport by', 'car.fill', '17:20'])
	assert.deepStrictEqual(stepAt('16:30', travel), ['Boards', 'figure.walk.departure', '17:50'])
	assert.strictEqual(homeOf([NEXT], at(4, '15:33'), true, travel).next?.boarding, '17:50')
})

it('fills the ring as takeoff nears and moves the plane along the arc', () => {
	assert.isTrue(
		rises(
			Array.map([3000, 600, 5, 0, -30], minutes => nextAt(minutes)?.fill ?? 0),
			Number.Order
		)
	)
	assert.strictEqual(nextAt(-60)?.fill, 1)
	assert.strictEqual(nextAt(60 * 24 * 9)?.fill, 0)
	assert.isTrue(
		rises(
			Array.map([3000, 5, -30, -90], minutes => nextAt(minutes)?.progress ?? 0),
			Number.Order
		)
	)
	assert.isAtMost(nextAt(-100)?.progress ?? 1, 0.92)
})
