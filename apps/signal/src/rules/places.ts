// Small places between the towns, each on a level shelf: what is left of a cloister, a camp, a lookout, the stumps of a
// watercourse. The country decides which kinds there are; two neighbours are never the same.
import {Array, Number, Option, Schema, Struct} from 'effect'

import {Bank} from './bank.ts'
import {house} from './courts.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import type {Stamp} from './mason.ts'
import {Facing, Frame} from './mason.ts'
import {forRange} from './math.ts'
import type {Solid} from './solid.ts'
import {FIELD, scatter} from './survey.ts'
import {HAMLET} from './ward.ts'
import {trailAt} from './watershed.ts'
import type {Leg, Watershed} from './watershed.ts'
import {IMAGES} from './yard.ts'
import type {Yard} from './yard.ts'

export const ROOM = 8

const BUILDERS = {
	arch(m: Yard, y: number) {
		m.put('root_arch', {u: 0, v: 0, y: y - 0.4}, Facing.Down, [9, 4.6, 2.4])
		for (const side of [-1, 1]) m.box({u: side * 3.2, v: 0}, [1, 0.9], [y - 0.9, y + 2.9])
		m.box({u: 0, v: 0}, [2.4, 0.85], [y + 2.9, y + 4.15], 'perch')
		return {u: 0, v: -2}
	},
	banner(m: Yard, y: number) {
		m.mast({u: 0, v: 1.6}, y)
		m.image(m.pick(IMAGES), {u: -2.6, v: 1.2, y}, 1.12)
		return {u: 0, v: -1.4}
	},
	camp(m: Yard, ground: number) {
		const y = m.footing({u: 0, v: 0, y: ground}, Facing.Down, [3, 1.2, 3])
		m.put('camp', {u: 0, v: 0, y}, Facing.Down, [3, 1.2, 3])
		for (const u of [-1.18, 1.18]) m.box({u, v: 0}, [0.3, 0.96], [y - 0.3, y + 0.5], 'bench')
		m.box({u: 0, v: 0}, [0.5, 0.5], [y - 0.3, y + 0.3], 'hearth')
		m.goods({u: -3.4, v: 3, y}, Facing.Down)
		m.goods({u: 3.6, v: 2.4, y}, Facing.Back)
		m.thing('rack', {u: 0.4, v: 4.6, y}, Facing.Down, [2, 1.9, 0.4])
		return {u: 0, v: -2.8}
	},
	cloister(m: Yard, y: number) {
		m.arcade({u: 0, v: 4.4}, Facing.Down, y, [-1, 0, 1])
		m.arcade({u: -4.4, v: 0}, Facing.Back, y, m.roll() < 0.5 ? [-1, 0, 1] : [0, 1])
		m.arcade({u: 4.4, v: 0}, Facing.On, y, m.roll() < 0.5 ? [1] : [-1, 1])
		m.fallen({u: 1.6, v: -5}, y)
		const middle = m.roll()
		if (middle < 0.4) m.thing('altar_niche', {u: 0, v: 3.05, y}, Facing.Down, [1.6, 2.4, 0.6])
		else if (middle < 0.7) m.thing('statue', {u: 0, v: 1.5, y}, Facing.Down, [1.2, 3.1, 1.2])
		else m.thing('basin', {u: 0, v: 1, y}, Facing.Down, [2.4, 1.1, 2.4])
		return {u: 0, v: -1.8}
	},
	// What is left of a watercourse, each stump lower than the last: a way up for whoever has a rope.
	course(m: Yard, y: number) {
		const falling = m.roll() < 0.5 ? 1 : -1
		forRange(-1, 2, k => {
			m.stump({u: k * 5.6, v: 1}, Number.decrement(y) - Number.increment(k * falling) * 2.3)
		})
		m.goods({u: 2.8, v: -3.4, y}, Facing.Down)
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
	hall(m: Yard, y: number) {
		m.ribs(-5, y, [-1, 1])
		m.ribs(0, y, [-1, 1])
		m.ribs(5, y, [-1])
		m.fallen({u: 4, v: 4.6}, y)
		m.thing('altar_niche', {u: -0.4, v: 6.6, y}, Facing.Down, [1.6, 2.4, 0.6])
		return {u: 0, v: 1}
	},
	image(m: Yard, y: number) {
		const size = m.roll(1.1, 1.7)
		m.image(m.pick(IMAGES), {u: 0, v: 1.8, y}, size)
		return {u: 0, v: -1.2}
	},
	// The keeper can cross the house from either side. Its lantern is
	// visible from the path; its other door opens into the hillside.
	inn(m: Yard, y: number) {
		house(m, y, {landmark: false, u: 0, v: 0})
		m.goods({u: -5.3, v: -2.7, y}, Facing.Back)
		m.goods({u: -5.3, v: 0.1, y}, Facing.Back)
		return {u: 0, v: -6.2}
	},
	// One who watches the land, and the horn he would blow.
	lookout(m: Yard, y: number) {
		m.horn({u: 1.8, v: 0.6}, y)
		forRange(-1, 2, k => {
			const at = {u: k * 2.8, v: 3.2}
			m.put(k === 1 ? 'ruin_b' : 'ruin_a', {...at, y: y - 1.4}, Facing.Down, [2.8, 3.4, 0.5])
			m.box(at, [1.4, 0.26], [y - 1.4, y + 0.4])
		})
		m.goods({u: -3, v: 1.65, y}, Facing.Back)
		return {u: -0.4, v: -0.6}
	},
	market(m: Yard, y: number) {
		m.stall({u: -4, v: 1.4}, Facing.Back, y)
		m.stall({u: 0, v: 4.4}, Facing.Down, y)
		m.stall({u: 4.1, v: 1}, Facing.On, y)
		m.thing('basin', {u: 0, v: 0.4, y}, Facing.Down, [2.4, 1.1, 2.4])
		m.goods({u: 3.4, v: -3, y}, Facing.Down)
		return {u: -1.4, v: -3}
	},
	pillar(m: Yard, y: number) {
		m.stump({u: 0, v: 1.6}, y - m.roll(1, 4.5))
		m.image('altar_niche', {u: 0, v: -0.46, y}, 1)
		return {u: 0, v: -2.2}
	},
	refuge(m: Yard, y: number) {
		m.shelter({u: 0, v: 2}, y)
		m.goods({u: -5.2, v: 1.2, y}, Facing.Down)
		m.mast({u: 5, v: 2}, y)
		return {u: 0, v: -2.4}
	},
	// Where a road or a bank leaves only room for a guard and his load.
	sign(m: Yard, y: number) {
		m.horn({u: 0, v: 1.6}, y)
		m.goods({u: 2.4, v: 1.4, y}, Facing.Down)
		return {u: 0, v: -1.4}
	},
	tank(m: Yard, y: number) {
		const at = {u: -1.6, v: 1.6}
		m.put('cistern', {...at, y: y - 0.1}, Facing.Down, [4.2, 5, 4.2])
		m.box(at, [1.95, 1.95], [y - 0.6, y + 4.9], 'stump')
		m.horn({u: 3.4, v: 2}, y)
		m.goods({u: 3.2, v: -1.4, y}, Facing.Down)
		return {u: 0.4, v: -3}
	},
	vault(m: Yard, y: number) {
		m.put('vault_rib', {u: -0.6, v: 1.6, y: y - 0.1}, Facing.Up, [6, 6.5, 0.8])
		m.image(m.pick(IMAGES), {u: 0, v: 1.6, y}, 1.12)
		m.box({u: -3.21, v: 1.6}, [0.39, 0.4], [y - 0.6, y + 2.8])
		m.box({u: -1, v: 1.6}, [1.1, 0.31], [y + 4.4, y + 5.9])
		m.box({u: 1.2, v: 1.6}, [1.2, 0.31], [y + 5.4, y + 6.4], 'perch')
		return {u: 0, v: -1.2}
	}
}
type PlaceName = typeof PlaceName.Type
export const PlaceName = Schema.Literals(Struct.keys(BUILDERS))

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
function furnish(m: Bank, y: number, index: number, kinds: readonly [PlaceName, ...PlaceName[]]) {
	const nth = index % kinds.length
	const kind = kinds[nth < 0 ? nth + kinds.length : nth] ?? kinds[0]
	return BUILDERS[kind === 'inn' && !m.hasFloor(7.4, HAMLET + 2, y) ? 'refuge' : kind](m, y)
}

export function placeAt(
	land: Watershed,
	cell: {readonly i: number; readonly j: number; readonly roads: readonly Leg[]},
	shelf: {readonly x: number; readonly z: number}
) {
	const x = shelf.x
	const z = shelf.z
	const walk = trailAt(cell.roads, x, z)
	const away = Math.sqrt(walk.d)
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
	const kinds = land.biomeAt(x, z).places[wide ? 'wide' : 'small']
	// Open the court to the path, with its tall back visible on both approaches.
	const turn =
		walk.d < 100 ? exactAtan2(walk.sideX, walk.sideZ) : scatter(cell.i, cell.j, land.seed + 610) * Math.PI * 2
	const m = new Bank(land, new Frame({x, z}, {x: exactSin(turn), z: exactCos(turn)}), [cell.i, cell.j, land.seed + 600])
	// Stepping one field aside or two along changes the kind.
	const guard = furnish(m, y, cell.i + 2 * cell.j + land.seed, kinds)
	if (wide && land.biomeAt(x, z).style === 'comb') {
		// Snow hides what is low: a flag stands over the drifts to walk to.
		m.mast({u: -5.6, v: -5.2}, y, 0.6)
	}
	if (!m.fits) return Option.none<Place>()
	const east = m.frame.east(guard.u, guard.v)
	const south = m.frame.south(guard.u, guard.v)
	return Option.some<Place>({
		guard: {x: east, y: land.read(east, south, 'bed'), yaw: turn + Math.PI, z: south},
		solids: m.solids,
		stamps: m.stamps,
		x,
		z
	})
}
