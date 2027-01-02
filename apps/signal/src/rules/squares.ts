// What stands on an open square between houses. Two quarters of one town, whose numbers follow one another, never have the
// same; which there are is up to the country.
import {Number, Schema} from 'effect'

import {Facing} from './mason.ts'
import type {Style} from './mason.ts'
import type {Yard} from './yard.ts'

const KINDS: Readonly<Record<Style, readonly [Kind, ...Kind[]]>> = {
	comb: ['well', 'garden', 'market', 'lookout'],
	open: ['garden', 'market', 'well', 'cloister', 'pool', 'lookout'],
	root: ['garden', 'cloister', 'guardian', 'well'],
	split: ['market', 'well', 'guardian', 'pool', 'garden', 'cloister', 'lookout']
}
const BENCH = [2, 0.5, 0.45] as const
const BARRELS = [1.5, 1.2, 1.2] as const
const CRATES = [1.7, 1.5, 1.2] as const

type Kind = typeof Kind.Type
const Kind = Schema.Literals(['cloister', 'garden', 'guardian', 'lookout', 'market', 'pool', 'well'])

// Each works round the middle, five metres from the street and from the wall behind, `half` from the houses beside it.
// Leave the sightline down the centre open where it meets the street; anchor the square with one clear focal mass.
const BUILDERS: Readonly<Record<Kind, (m: Yard, y: number, half: number) => void>> = {
	// A covered walk on two sides with a clear statue/altar anchor.
	cloister(m, y, half) {
		m.arcade({u: 0, v: 4.1}, Facing.Down, y, [-1, 0, 1])
		m.arcade({u: 0.6 - half, v: -0.4}, Facing.Back, y, [0, 1])
		m.thing('altar_niche', {u: 1.4, v: 1.2, y}, Facing.Down, [1.6, 2.4, 0.6])
		m.thing('bench', {u: half - 1.3, v: 0.4, y}, Facing.On, BENCH)
		m.thing('basin', {u: -1.2, v: -2.4, y}, Facing.Down, [2.2, 1, 2.2])
	},
	// The overhanging tree of the quarter in a stone planter, with seats and a basin round it.
	garden(m, y, half) {
		const side = m.roll() < 0.5 ? -1 : 1
		const u = side * (half * 0.24)
		m.put('bent_pine_wood', {u, v: 1.2, y: y - 0.1}, Facing.Down, [5.4, 10.2, 5.4])
		m.box({u, v: 1.2}, [0.95, 0.95], [y - 0.4, y + 0.55], 'slab')
		m.put('flags', {u, v: 1.2, y: y - 0.1}, Facing.Down, [1.9, 0.65, 1.9])
		m.box({u, v: 1.2}, [0.42, 0.42], [y + 0.5, y + 4], 'column')
		m.thing('bench', {u: -side * (half - 1.6), v: 0.8, y}, side > 0 ? Facing.Back : Facing.On, BENCH)
		m.thing('basin', {u: -side * 1.4, v: -2.6, y}, Facing.Down, [2.4, 1.1, 2.4])
		m.thing('barrels', {u: side * (half - 1.3), v: 3.4, y}, Facing.Down, BARRELS)
	},
	// Twice as tall as the ones by the road, framed by candles and benches.
	guardian(m, y, half) {
		m.thing('statue', {u: 0, v: 1.5, y}, Facing.Down, [2.6, 6.8, 2.6])
		for (const side of [-1, 1]) {
			m.thing('candles', {u: side * 2.9, v: -0.2, y}, Facing.Down, [0.5, 1.5, 0.5])
			m.thing('bench', {u: side * (half - 1.1), v: 1.6, y}, side < 0 ? Facing.Back : Facing.On, BENCH)
		}
	},
	// A paved terrace with a pennant mast, lantern post and overhanging pine framing the view.
	lookout(m, y, half) {
		const side = m.roll() < 0.5 ? -1 : 1
		m.put('bent_pine_wood', {u: side * (half - 2.1), v: 1.6, y: y - 0.2}, Facing.Down, [4.6, 9.2, 4.6])
		m.box({u: side * (half - 2.1), v: 1.6}, [0.42, 0.42], [y - 0.6, y + 4], 'column')
		m.mast({u: -side * (half - 1.6), v: 2.2}, y)
		m.thing('bench', {u: 0, v: 3.4, y}, Facing.Down, BENCH)
		m.thing('barrels', {u: -side * (half - 1.4), v: -1.6, y}, Facing.Down, BARRELS)
	},
	market(m, y, half) {
		m.stall({u: 1.5 - half, v: 1.2}, Facing.Back, y)
		m.stall({u: 0.2, v: 3.6}, Facing.Down, y)
		m.stall({u: half - 1.5, v: 0.6}, Facing.On, y)
		m.thing('crates', {u: 1.4 - half, v: -2.1, y}, Facing.Down, CRATES)
		m.thing('barrels', {u: half - 1.4, v: 3.6, y}, Facing.Down, BARRELS)
		m.mast({u: half - 1.3, v: -2.4}, y)
	},
	pool(m, y, half) {
		m.thing('basin', {u: 0, v: 0.4, y}, Facing.Down, [4.4, 0.9, 4.4])
		m.thing('statue', {u: 1.3 - half, v: 3.6, y}, Facing.Down, [1.2, 3.1, 1.2])
		m.put('awning', {u: half - 1.6, v: 3.4, y: y + 2.1}, Facing.Down, [2.8, 1, 2.2])
		m.thing('bench', {u: half - 1.6, v: 3.4, y}, Facing.Down, BENCH)
	},
	// Where the quarter keeps its water, high enough to look out from.
	well(m, y, half) {
		m.put('cistern', {u: -0.9, v: 1.1, y: y - 0.1}, Facing.Down, [4.2, 5, 4.2])
		m.box({u: -0.9, v: 1.1}, [1.95, 1.95], [y - 0.6, y + 4.9], 'stump')
		m.thing('crates', {u: half - 1.1, v: 3.8, y}, Facing.Down, CRATES)
		m.thing('barrels', {u: Number.decrement(half), v: -1.1, y}, Facing.Back, BARRELS)
		m.mast({u: 1.2 - half, v: -2.2}, y)
	}
}

export function occupySquare(m: Yard, y: number, half: number, nth: number) {
	const kinds = KINDS[m.style]
	BUILDERS[kinds[Math.abs(nth) % kinds.length] ?? kinds[0]](m, y, half)
}
