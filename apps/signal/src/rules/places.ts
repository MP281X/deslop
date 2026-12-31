// Small places between the towns, each on a level shelf: what is left of a cloister, a camp, a lookout, the stumps of a
// watercourse. The country decides which kinds there are; two neighbours are never the same.
import {Array, Number, Option} from 'effect'

import {climateAt} from './climate.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Stamp} from './mason.ts'
import {Facing, Frame} from './mason.ts'
import {forRange} from './math.ts'
import type {Solid} from './solid.ts'
import {FIELD, scatter} from './survey.ts'
import {distanceToRoad} from './watershed.ts'
import type {Leg, Watershed} from './watershed.ts'
import {Yard} from './yard.ts'

const KINDS = {
	comb: {small: ['banner', 'sign', 'image', 'pillar'], wide: ['refuge', 'lookout', 'tank', 'camp', 'course']},
	open: {small: ['pillar', 'image', 'vault', 'sign'], wide: ['camp', 'course', 'lookout', 'cloister', 'market']},
	root: {small: ['arch', 'vault', 'image', 'sign'], wide: ['cloister', 'gateway', 'hall', 'camp', 'lookout']},
	split: {small: ['pillar', 'sign', 'vault', 'image'], wide: ['course', 'market', 'cloister', 'lookout', 'camp']}
} as const
export const ROOM = 8

const BUILDERS = {
	arch(m: Yard, y: number) {
		m.put('root_arch', {u: 0, v: 0, y: y - 0.4}, Facing.Down, [9, 4.6, 2.4])
		for (const side of [-1, 1]) m.box({u: side * 3.2, v: 0}, [1, 0.9], [y - 0.9, y + 2.9])
		m.box({u: 0, v: 0}, [2.4, 0.85], [y + 2.9, y + 4.15], 'perch')
		return {u: 0, v: -2}
	},
	banner(m: Yard, y: number) {
		m.put('mast', {u: 0, v: 1.6, y: y - 0.2}, Facing.Down, [1.4, 11, 1.4])
		m.box({u: 0, v: 1.6}, [0.5, 0.5], [y - 0.6, y + 2], 'column')
		return {u: 0, v: -1.4}
	},
	camp(m: Yard, y: number) {
		m.put('camp', {u: 0, v: 0, y}, Facing.Down, [3, 1.2, 3])
		for (const u of [-1.18, 1.18]) m.box({u, v: 0}, [0.3, 0.96], [y - 0.3, y + 0.5], 'bench')
		m.box({u: 0, v: 0}, [0.5, 0.5], [y - 0.3, y + 0.3], 'hearth')
		m.thing('crates', {u: -3.4, v: 3}, Facing.Down, [1.7, 1.5, 1.2], y)
		m.thing(m.roll() < 0.5 ? 'barrels' : 'sacks', {u: 3.6, v: 2.4}, Facing.Back, [1.4, 1, 1.1], y)
		m.thing('rack', {u: 0.4, v: 4.6}, Facing.Down, [2, 1.9, 0.4], y)
		return {u: 0, v: -2.8}
	},
	cloister(m: Yard, y: number) {
		m.arcade({u: 0, v: 4.4}, Facing.Down, y, [-1, 0, 1])
		m.arcade({u: -4.4, v: 0}, Facing.Back, y, m.roll() < 0.5 ? [-1, 0, 1] : [0, 1])
		m.arcade({u: 4.4, v: 0}, Facing.On, y, m.roll() < 0.5 ? [1] : [-1, 1])
		const lying = {u: 1.6, v: -5}
		m.put('fallen', {...lying, y: y - 0.2}, Facing.Down, [5, 1.6, 1.6])
		m.box(lying, [2.4, 0.6], [y - 0.4, y + 1.2], 'fallen')
		const middle = m.roll()
		if (middle < 0.4) m.thing('altar_niche', {u: 0, v: 3.85}, Facing.Down, [1.6, 2.4, 0.6], y)
		else if (middle < 0.7) m.thing('statue', {u: 0, v: 1.5}, Facing.Down, [1.2, 3.1, 1.2], y)
		else m.thing('basin', {u: 0, v: 1}, Facing.Down, [2.4, 1.1, 2.4], y)
		return {u: 0, v: -1.8}
	},
	// What is left of a watercourse, each stump lower than the last: a way up for whoever has a rope.
	course(m: Yard, y: number) {
		const falling = m.roll() < 0.5 ? 1 : -1
		forRange(-1, 2, k => {
			const at = {u: k * 5.6, v: 1}
			const base = Number.decrement(y) - Number.increment(k * falling) * 2.3
			m.put('stump', {...at, y: base}, Facing.Down, [2.6, 9.4, 3.2])
			m.box(at, [1.15, 1.45], [base, base + 7.8], 'pier')
			m.box(at, [1.3, 1.6], [base + 7.8, base + 9.1], 'stump')
		})
		m.thing('crates', {u: 2.8, v: -3.4}, Facing.Down, [1.7, 1.5, 1.2], y)
		return {u: -2.6, v: -3}
	},
	// Two roots that grew across one another.
	gateway(m: Yard, y: number) {
		for (const v of [-2.6, 3]) {
			m.put('root_arch', {u: 0, v, y: y - 0.15}, v < 0 ? Facing.Down : Facing.Up, [9, 4.6, 2.4])
			for (const side of [-1, 1]) m.box({u: side * 3.2, v}, [1, 0.9], [y - 0.6, y + 3.1])
			m.box({u: 0, v}, [2.4, 0.85], [y + 3.2, y + 4.4], 'perch')
		}
		const lying = {u: 6.6, v: 0.2}
		m.put('fallen', {...lying, y: y - 0.2}, Facing.Back, [5, 1.6, 1.6])
		m.box(lying, [0.6, 2.4], [y - 0.4, y + 1.2], 'fallen')
		return {u: 0, v: 0.2}
	},
	// Two half ribs make a vault; where one has fallen the sky comes in.
	hall(m: Yard, y: number) {
		forRange(-1, 2, k => {
			for (const hand of k === 1 ? [-1] : [-1, 1]) {
				const at = {u: hand * -3, v: k * 5}
				m.put('vault_rib', {...at, y: y - 0.1}, hand === 1 ? Facing.Up : Facing.Down, [6, 6.5, 0.8])
				m.box({u: hand * -5.61, v: at.v}, [0.39, 0.4], [y - 0.6, y + 2.8])
				m.box({u: hand * -4.9, v: at.v}, [0.5, 0.31], [y + 2.8, y + 4.6])
				m.box({u: hand * -3.4, v: at.v}, [1.1, 0.31], [y + 4.4, y + 5.9])
				m.box({u: hand * -1.2, v: at.v}, [1.2, 0.31], [y + 5.4, y + 6.4], 'perch')
			}
		})
		const lying = {u: 4, v: 4.6}
		m.put('fallen', {...lying, y: y - 0.2}, Facing.Down, [5, 1.6, 1.6])
		m.box(lying, [2.4, 0.6], [y - 0.4, y + 1.2], 'fallen')
		m.thing('altar_niche', {u: -0.4, v: 6.6}, Facing.Down, [1.6, 2.4, 0.6], y)
		return {u: 0, v: 1}
	},
	image(m: Yard, y: number) {
		const size = m.roll(1.1, 1.7)
		m.thing('statue', {u: 0, v: 1.8}, Facing.Down, [1.2 * size, 3.1 * size, 1.2 * size], y)
		return {u: 0, v: -1.2}
	},
	// One who watches the land, and the horn he would blow.
	lookout(m: Yard, y: number) {
		m.horn({u: 1.8, v: 0.6}, y)
		forRange(-1, 2, k => {
			const at = {u: k * 2.8, v: 3.2}
			m.put(k === 1 ? 'ruin_b' : 'ruin_a', {...at, y: y - 1.4}, Facing.Down, [2.8, 3.4, 0.5])
			m.box(at, [1.4, 0.26], [y - 1.4, y + 0.4])
		})
		m.thing('crates', {u: -3, v: 2.3}, Facing.Back, [1.7, 1.5, 1.2], y)
		return {u: -0.4, v: -0.6}
	},
	market(m: Yard, y: number) {
		for (const stall of [
			[-4, 1.4, Facing.Back],
			[0, 4.4, Facing.Down],
			[4.1, 1, Facing.On]
		] as const) {
			m.put('stall', {u: stall[0], v: stall[1], y}, stall[2], [2.8, 2.6, 2])
			const half = stall[2] === Facing.Down ? ([1.35, 0.95] as const) : ([0.95, 1.35] as const)
			m.box({u: stall[0], v: stall[1]}, half, [y - 0.4, Number.increment(y)], 'counter')
		}
		m.thing('basin', {u: 0, v: 0.4}, Facing.Down, [2.4, 1.1, 2.4], y)
		m.thing('crates', {u: 3.4, v: -3}, Facing.Down, [1.7, 1.5, 1.2], y)
		return {u: -1.4, v: -3}
	},
	pillar(m: Yard, y: number) {
		const base = y - m.roll(1, 4.5)
		m.put('stump', {u: 0, v: 1.6, y: base}, Facing.Down, [2.6, 9.4, 3.2])
		m.box({u: 0, v: 1.6}, [1.15, 1.45], [base, base + 7.8], 'pier')
		m.box({u: 0, v: 1.6}, [1.3, 1.6], [base + 7.8, base + 9.1], 'stump')
		return {u: 0, v: -1.6}
	},
	// Stones that let the snow slide over: open to the lee.
	refuge(m: Yard, y: number) {
		m.put('shelter', {u: 0, v: 2, y: y - 0.05}, Facing.Down, [5.6, 3.6, 4.4])
		forRange(0, 5, k => {
			const v = 4.2 - (k + 0.5) * 0.88
			const top = y + 0.34 + (3.26 * Number.increment(k)) / 5
			m.solid({u0: -2.8, u1: 2.8, v0: v - 0.44, v1: v + 0.44, y0: k === 0 ? y - 0.6 : top - 0.95, y1: top}, 'roof', {
				stand: false
			})
			for (const u of [-2.5, 2.5]) m.box({u, v}, [0.3, 0.44], [y - 0.6, top])
		})
		m.thing('barrels', {u: -5.2, v: 1.2}, Facing.Down, [1.5, 1.2, 1.2], y)
		m.put('mast', {u: 5, v: 2, y: y - 0.2}, Facing.Down, [1.4, 11, 1.4])
		m.box({u: 5, v: 2}, [0.5, 0.5], [y - 0.6, y + 2], 'column')
		return {u: 0, v: -2.4}
	},
	// Where a road or a bank leaves no more room than for one thing and whoever minds it.
	sign(m: Yard, y: number) {
		m.horn({u: 0, v: 1.6}, y)
		return {u: 0, v: -1.4}
	},
	tank(m: Yard, y: number) {
		const at = {u: -1.6, v: 1.6}
		m.put('cistern', {...at, y: y - 0.1}, Facing.Down, [4.2, 5, 4.2])
		m.box(at, [1.95, 1.95], [y - 0.6, y + 4.9], 'stump')
		m.horn({u: 3.4, v: 2}, y)
		m.thing('barrels', {u: 3.2, v: -1.4}, Facing.Down, [1.5, 1.2, 1.2], y)
		return {u: 0.4, v: -3}
	},
	vault(m: Yard, y: number) {
		m.put('vault_rib', {u: -0.6, v: 1.6, y: y - 0.1}, Facing.Up, [6, 6.5, 0.8])
		m.box({u: -3.21, v: 1.6}, [0.39, 0.4], [y - 0.6, y + 2.8])
		m.box({u: -1, v: 1.6}, [1.1, 0.31], [y + 4.4, y + 5.9])
		m.box({u: 1.2, v: 1.6}, [1.2, 0.31], [y + 5.4, y + 6.4], 'perch')
		return {u: 0, v: -1.2}
	}
}
function countryAt(x: number, z: number, seed: number) {
	const climate = climateAt(x, z, seed)
	if (climate.comb > 0.5) return 'comb'
	if (climate.root > 0.5) return 'root'
	return climate.split > 0.5 ? 'split' : 'open'
}

// Whole within its own field: only one field answers for what stands there.
function fits(x: number, z: number) {
	const u = x - Math.floor(x / FIELD) * FIELD
	const v = z - Math.floor(z / FIELD) * FIELD
	return Array.every([u, FIELD - u, v, FIELD - v], room => room > ROOM) && exactHypot(x, z) > 60
}

export type Place = {
	readonly guard: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number}
	readonly solids: readonly Solid[]
	readonly stamps: readonly Stamp[]
	readonly x: number
	readonly z: number
}
// What stands on a shelf, unless a road runs across it.
export function placeAt(
	land: Watershed,
	cell: {readonly i: number; readonly j: number; readonly roads: readonly Leg[]},
	shelf: {readonly x: number; readonly z: number}
) {
	const x = shelf.x
	const z = shelf.z
	const away = distanceToRoad(cell.roads, x, z)
	if (away < 5) return Option.none<Place>()
	const y = land.read(x, z, 'bed')
	function level(r: number) {
		return Array.every(
			Array.range(0, 7),
			k => Math.abs(land.read(x + r * exactCos(k * 0.7854), z + r * exactSin(k * 0.7854), 'bed') - y) < 0.9
		)
	}
	const wide = away > ROOM + 1.6 && level(6)
	if (!fits(x, z) || !level(3)) return Option.none<Place>()
	const kinds = KINDS[countryAt(x, z, land.seed)][wide ? 'wide' : 'small']
	const turn = scatter(cell.i, cell.j, land.seed + 610) * Math.PI * 2
	const m = new Yard(new Frame({x, z}, {x: exactSin(turn), z: exactCos(turn)}), [cell.i, cell.j, land.seed + 600])
	// Stepping one field aside or two along changes the kind.
	const nth = (cell.i + 2 * cell.j + land.seed) % kinds.length
	const guard = BUILDERS[kinds[nth < 0 ? nth + kinds.length : nth] ?? 'camp'](m, y)
	return Option.some<Place>({
		guard: {x: m.frame.east(guard.u, guard.v), y, yaw: turn + Math.PI, z: m.frame.south(guard.u, guard.v)},
		solids: m.solids,
		stamps: m.stamps,
		x,
		z
	})
}
