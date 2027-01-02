// What stands round the court of a settlement, when it is more than houses round a green. The way runs through along v and
// stays clear.
import {Array, Tuple} from 'effect'

import {Facing} from './mason.ts'
import {forRange} from './math.ts'
import {HAMLET, hamlet} from './ward.ts'
import type {Yard} from './yard.ts'

function hands(m: Yard) {
	return Tuple.make(m.roll() < 0.5 ? -1 : 1, m.roll() < 0.5 ? -1 : 1)
}
export function house(m: Yard, y: number, at: {readonly landmark: boolean; readonly u: number; readonly v: number}) {
	// Only the house is roofed. The rest of the yard takes the weather.
	m.underCover(() => hamlet(m, y + 0.12, [{landmark: at.landmark, u: at.u - 3.7, v: at.v - HAMLET / 2, width: 7.4}]))
}

// The nave has lost its roof, the walks to either side stand.
export function cloister(m: Yard, y: number) {
	const [hand, end] = hands(m)
	forRange(0, 4, k => {
		m.ribs([-9.4, -3.6, 3.6, 9.4][k] ?? 0, y, m.roll() < 0.3 ? [-1] : [-1, 1])
	})
	for (const side of [-1, 1]) {
		m.arcade(
			{u: side * 9.8, v: 0},
			side < 0 ? Facing.Back : Facing.On,
			y,
			Array.filter(Array.range(-3, 3), () => m.roll() < 0.74)
		)
		m.thing('statue', {u: side * 6.6, v: 0, y}, side < 0 ? Facing.Back : Facing.On, [1.3, 3.4, 1.3])
	}
	m.stump({u: 13 * hand, v: 11.4 * end}, y - m.roll(0.6, 2))
	m.fallen({u: -9.4 * hand, v: 12.2 * end}, y)
}

// A market under one tall house.
export function market(m: Yard, y: number) {
	const [hand, end] = hands(m)
	house(m, y, {landmark: true, u: 9 * hand, v: 6.6 * end})
	const inward = hand < 0 ? Facing.On : Facing.Back
	m.stall({u: -5.4 * hand, v: -8.6 * end}, inward, y)
	m.stall({u: -5.4 * hand, v: -4.4 * end}, inward, y)
	m.stall({u: -9.6 * hand, v: 1.8 * end}, Facing.Down, y)
	m.stall({u: 6 * hand, v: -7 * end}, hand < 0 ? Facing.Back : Facing.On, y)
	m.put('cistern', {u: -9 * hand, v: 9 * end, y: y - 0.1}, Facing.Down, [4.2, 5, 4.2])
	m.box({u: -9 * hand, v: 9 * end}, [1.95, 1.95], [y - 0.6, y + 4.9], 'stump')
	m.goods({u: 9.6 * hand, v: -4.4 * end, y}, Facing.Down)
	m.thing('sacks', {u: -9.4 * hand, v: -6.6 * end, y}, Facing.Down, [1.4, 1, 1.1])
	m.mast({u: 11.6 * hand, v: -11 * end}, y)
	m.mast({u: -11.6 * hand, v: -11.6 * end}, y)
}

// A broken watercourse comes down through the court, each pier lower than the last, and still fills a tank.
export function weir(m: Yard, y: number) {
	const [hand, end] = hands(m)
	forRange(0, 4, k => {
		m.stump({u: ([-11.6, -5.4, 5.4, 11.6][k] ?? 0) * hand, v: 0}, y - 0.2 - k * 1.9)
	})
	const tank = {u: 11 * hand, v: -5.6 * end}
	m.put('cistern', {...tank, y: y - 0.1}, Facing.Down, [4.2, 5, 4.2])
	m.box(tank, [1.95, 1.95], [y - 0.6, y + 4.9], 'stump')
	house(m, y, {landmark: false, u: -8.9 * hand, v: 7.8 * end})
	house(m, y, {landmark: false, u: 8.9 * hand, v: 8.2 * end})
	m.fallen({u: -7.4 * hand, v: -6.4 * end}, y)
	m.thing('barrels', {u: 6.6 * hand, v: -8.8 * end, y}, Facing.Down, [1.5, 1.2, 1.2])
}
