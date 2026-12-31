// What stands on an open square between houses. Two quarters of one town, whose numbers follow one another, never have the
// same; which there are is up to the country.
import {Schema} from 'effect'

import {Facing} from './mason.ts'
import type {Style} from './mason.ts'
import type {Yard} from './yard.ts'

const KINDS: Readonly<Record<Style, readonly [Kind, ...Kind[]]>> = {
	comb: ['well', 'garden', 'market'],
	root: ['garden', 'cloister', 'guardian'],
	split: ['market', 'well', 'guardian', 'pool', 'garden', 'market', 'cloister']
}
const BENCH = [2, 0.5, 0.45] as const
const BARRELS = [1.5, 1.2, 1.2] as const
const CRATES = [1.7, 1.5, 1.2] as const

type Kind = typeof Kind.Type
const Kind = Schema.Literals(['cloister', 'garden', 'guardian', 'market', 'pool', 'well'])

// Each works round the middle, five metres from the street and from the wall behind, `half` from the houses beside it.
const BUILDERS: Readonly<Record<Kind, (m: Yard, y: number, half: number) => void>> = {
	// A covered walk on two sides.
	cloister(m, y, half) {
		m.arcade({u: 0, v: 4.2}, Facing.Down, y, [-1, 0, 1])
		m.arcade({u: 0.5 - half, v: -0.5}, Facing.Back, y, [0, 1])
		m.thing('altar_niche', {u: 1.2, v: 0.6, y}, Facing.Down, [1.6, 2.4, 0.6])
		m.thing('bench', {u: half - 1.2, v: 0, y}, Facing.On, BENCH)
	},
	// The one tree of the quarter, with seats round it.
	garden(m, y) {
		m.put('bent_pine_wood', {u: 0, v: 0.6, y: y - 0.3}, Facing.Down, [4.6, 9, 4.6])
		m.box({u: 0, v: 0.6}, [0.42, 0.42], [y - 0.6, y + 4], 'column')
		m.thing('bench', {u: -2.6, v: 0.6, y}, Facing.Back, BENCH)
		m.thing('bench', {u: 2.6, v: 0.6, y}, Facing.On, BENCH)
		m.thing('basin', {u: 0, v: -2.9, y}, Facing.Down, [2.4, 1.1, 2.4])
	},
	// Twice as tall as the ones by the road.
	guardian(m, y, half) {
		m.thing('statue', {u: 0, v: 1.2, y}, Facing.Down, [2.5, 6.4, 2.5])
		for (const side of [-1, 1]) {
			m.thing('candles', {u: side * 2.9, v: -0.4, y}, Facing.Down, [0.5, 1.5, 0.5])
			m.thing('bench', {u: side * (half - 0.9), v: 1.6, y}, Facing.Back, BENCH)
		}
	},
	market(m, y, half) {
		m.stall({u: 1.4 - half, v: 1.2}, Facing.Back, y)
		m.stall({u: 0.2, v: 3.7}, Facing.Down, y)
		m.stall({u: half - 1.4, v: 0.4}, Facing.On, y)
		m.thing('crates', {u: 0.3, v: -1.2, y}, Facing.Down, CRATES)
		m.thing('barrels', {u: 3.4, v: 4, y}, Facing.Down, BARRELS)
	},
	pool(m, y, half) {
		m.thing('basin', {u: 0, v: 0.4, y}, Facing.Down, [4.4, 0.9, 4.4])
		m.thing('statue', {u: 1.1 - half, v: 3.8, y}, Facing.Down, [1.2, 3.1, 1.2])
		m.put('awning', {u: half - 1.5, v: 3.6, y: y + 2.1}, Facing.Down, [2.8, 1, 2.2])
	},
	// Where the quarter keeps its water, high enough to look out from.
	well(m, y, half) {
		m.put('cistern', {u: -0.8, v: 0.9, y: y - 0.1}, Facing.Down, [4.2, 5, 4.2])
		m.box({u: -0.8, v: 0.9}, [1.95, 1.95], [y - 0.6, y + 4.9], 'stump')
		m.thing('crates', {u: half - 0.9, v: 4.2, y}, Facing.Down, CRATES)
		m.thing('barrels', {u: half - 0.8, v: -1, y}, Facing.Back, BARRELS)
	}
}

export function occupySquare(m: Yard, y: number, half: number, nth: number) {
	const kinds = KINDS[m.style]
	BUILDERS[kinds[Math.abs(nth) % kinds.length] ?? kinds[0]](m, y, half)
}
