// What stands beside a road or over it, on ground of any slope: a wall to walk along, a roof out of the wind, an arch to
// go through. A road never runs far without one.
import {Array, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Bank} from './bank.ts'
import {Facing, Frame} from './mason.ts'
import {forRange, larger, smaller} from './math.ts'
import type {Solid} from './solid.ts'
import {structureOf} from './structures.ts'
import {FIELD, scatter} from './survey.ts'
import type {Leg, Shoulder, Watershed} from './watershed.ts'
import {isAcross, isWhole} from './wilds.ts'
import type {Free, Plot} from './wilds.ts'
import {IMAGES} from './yard.ts'
import type {Yard} from './yard.ts'

// The kinds he goes through, under them.
const OVER: readonly (typeof WaysideName.Type)[] = ['arch', 'course', 'ribs', 'streamers']

// Metres from the middle of the road that stay free.
const FREE = 2
// Metres above it, for whoever jumps.
const CLEAR = 2.6
// How many spots are looked at for each kind.
const TRIES = 8
// Metres to each side of a thing where the ground must be as high as under it.
const AROUND = [
	[-1.1, 0],
	[1.1, 0],
	[0, -1.1],
	[0, 1.1]
] as const

type Ground = (u: number, v: number) => number
// The road runs along u through the middle; the open side is v.
const BUILDERS = {
	arcade(m: Yard, ground: Ground) {
		const y = smaller(ground(-3.6, 5), ground(3.6, 5))
		m.arcade({u: 0, v: 5}, Facing.Down, y, m.roll() < 0.4 ? [-1, 0, 1] : m.pick([[-1, 0] as const, [0, 1] as const]))
		const lying = {u: m.roll(-2, 2), v: 7.6}
		m.fallen(lying, ground(lying.u, lying.v))
	},
	// Over the road, which runs along v.
	arch(m: Yard, ground: Ground) {
		const y = larger(smaller(ground(-3.7, 0), ground(3.7, 0)), ground(0, 0) - 0.7)
		m.put('root_arch', {u: 0, v: 0, y: y - 0.2}, Facing.Down, [10.4, 5.2, 2.4])
		for (const side of [-1, 1]) m.pillar({u: side * 3.7, v: 0}, [1.1, 0.9], [y - 3.6, y + 3.4])
		m.box({u: 0, v: 0}, [2.6, 0.85], [y + 3.5, y + 4.9], 'perch')
	},
	// Over the road, which runs along v. It came later than the watercourse, and went between two of its piers.
	course(m: Yard, ground: Ground) {
		const falling = m.roll() < 0.5 ? 1 : -1
		const top = ground(0, 0)
		for (const k of [-0.5, 0.5, 1.5]) {
			const u = k * 7.4
			m.stump({u, v: 0}, smaller(top - 1.6 - (k * falling + 1.5) * 1.6, ground(u, 0) - 0.6))
		}
	},
	// A load that never arrived.
	load(m: Yard, ground: Ground) {
		const side = m.roll() < 0.5 ? 1 : -1
		const spots = [
			{u: -2.1 * side, v: 3.9},
			{u: 1.4 * side, v: 4.4},
			{u: 0.4 * side, v: 7.2}
		]
		for (const at of Array.drop(spots, m.roll() < 0.4 ? 1 : 0)) {
			m.goods({...at, y: ground(at.u, at.v)}, m.pick([Facing.Down, Facing.Back]))
		}
	},
	// Poles that show the way when the road is under snow.
	poles(m: Yard, ground: Ground) {
		forRange(-1, 2, k => {
			const at = {u: k * 6, v: k === 0 ? -3.4 : 3.4}
			m.mast(at, ground(at.u, at.v), m.roll(0, 2.4))
		})
	},
	// Over the road, which runs along v: a vault that lost its walls.
	ribs(m: Yard, ground: Ground) {
		const y = larger(smaller(ground(-5.6, 0), ground(5.6, 0)), ground(0, 0) - 1.2)
		const lost = m.pick([-1, 0, 1])
		forRange(-1, 2, k => {
			m.ribs(k * 4.6, y, k === lost ? [-1] : [-1, 1])
		})
	},
	roof(m: Yard, ground: Ground) {
		const y = smaller(ground(0, 4.6), ground(0, 8.4))
		m.shelter({u: 0, v: 6.6}, y)
		m.thing('rack', {u: 4.6, v: 5.4, y: ground(4.6, 5.4)}, Facing.On, [2, 1.9, 0.4])
	},
	statues(m: Yard, ground: Ground) {
		const size = m.roll(1, 1.5)
		const part = m.pick(IMAGES)
		for (const u of m.roll() < 0.5 ? [0] : [-2.25, 2.25]) m.image(part, {u, v: 5.6, y: ground(u, 5.6)}, size)
	},
	streamers(m: Yard, ground: Ground) {
		const y = larger(ground(-3, 0), ground(3, 0))
		m.put('streamers', {u: 0, v: 0, y}, Facing.Down, [6.4, 5.4, 0.6])
		for (const u of [-3, 3]) {
			const facing = u > 0 ? Facing.Down : Facing.Up
			const seat = m.footing({u, v: 0, y: ground(u, 0)}, facing, [0.4, 5.4, 0.6], {passage: false})
			m.put('lamp_post', {u, v: 0, y: seat}, facing, [1.6, y + 5.4 - seat, 0.6])
			m.box({u, v: 0}, [0.2, 0.29], [seat - 0.5, y + 5.34], 'mast')
		}
	},
	// One pier still stands, the next lies at its foot: the first step up.
	stump(m: Yard, ground: Ground) {
		m.stump({u: -1.6, v: 5.4}, ground(-1.6, 5.4) - m.roll(3, 5.2))
		m.fallen({u: 1.8, v: 5.4}, ground(1.8, 5.4))
	},
	// What is left of the wall that kept the road.
	wall(m: Yard, ground: Ground) {
		const gap = m.pick([-1, 0, 2])
		forRange(-2, 3, k => {
			if (k === gap) return
			const at = {u: k * 2.8, v: 3.7}
			const y = smaller(ground(at.u - 1.4, at.v), ground(at.u + 1.4, at.v + 0.3)) - m.roll(0.4, 1.1)
			m.embed(m.roll() < 0.4 ? 'ruin_b' : 'ruin_a', {...at, y}, Facing.Down, [2.8, 3.4, 0.5])
			m.box(at, [1.4, 0.26], [y - 0.6, y + 1.8])
		})
	},
	// The lamp is visible from both ends of a bend. Its foot is
	// shorter than its roof; the high room takes the hook.
	watch(m: Yard, ground: Ground) {
		const at = {u: 0, v: 5.6}
		const y = m.footing({...at, y: ground(0, at.v)}, Facing.Down, [3.8, 1, 3.8], {passage: false})
		const h = m.roll(8.5, 13.8)
		m.put('watch', {...at, y}, Facing.Down, [4.8, h, 4.8])
		m.box(at, [1.78, 1.78], [y - 0.12, y + 0.53 * h], 'wall')
		m.box(at, [2, 2], [y + 0.53 * h, y + 0.78 * h], 'wall')
		m.box(at, [1.6, 1.6], [y + 0.78 * h, y + h], 'roof')
		m.image(m.pick(IMAGES), {u: 3.85, v: 4.7, y: ground(3.85, 4.7)}, 1.05)
	}
}
export const WaysideName = Schema.Literals(Struct.keys(BUILDERS))

export type Wayside = {
	readonly solids: readonly Solid[]
	readonly stamps: Yard['stamps']
	readonly x: number
	readonly z: number
}

function planted(land: Watershed, plot: Plot, solid: Solid, bed: number) {
	if (!isWhole(plot, solid, 0.8)) return false
	if (
		solid.name === 'wall' &&
		solid.y0 <= bed + CLEAR &&
		solid.y1 - bed > 4 &&
		Array.some(solid.outline, p => Math.abs(land.read(p.x, p.z, 'bed') - bed) > 0.13)
	) {
		return false
	}
	return true
}
// Whole within its own field, dry, standing on the ground, and nothing of it in the way of a road.
function stands(land: Watershed, plot: Plot, solid: Solid, first: Solid) {
	const x: number = solid.centre.x
	const z: number = solid.centre.z
	const bed = land.read(x, z, 'bed')
	if (
		structureOf(solid).material !== 'stone' &&
		(Math.abs(bed - land.read(first.centre.x, first.centre.z, 'bed')) > 1.6 ||
			Array.some(AROUND, at => Math.abs(bed - land.read(x + at[0], z + at[1], 'bed')) > 0.5))
	) {
		return false
	}
	if (!planted(land, plot, solid, bed)) return false
	if (solid.y0 > bed + CLEAR || Array.contains(['roof', 'slab'], solid.name)) return true
	return (
		solid.y0 < bed + 0.1 &&
		solid.y1 > bed + 0.3 &&
		bed > land.read(x, z, 'water') + 0.3 &&
		!isAcross(plot, solid, [FREE, FREE + 2])
	)
}

function beside(
	k: number,
	plan: {readonly dice: (n: number) => number; readonly legs: readonly Leg[]; readonly shelf: Option.Option<Shoulder>},
	options: {readonly over: boolean}
) {
	const point = (k % TRIES === 0 ? Option.getOrUndefined(plan.shelf) : undefined) ?? {
		hand: plan.dice(k + 850) < 0.5 ? 1 : -1,
		leg: plan.legs[Math.floor(plan.dice(k + 650) * plan.legs.length)],
		t: plan.dice(k + 750)
	}
	if (Predicate.isUndefined(point.leg)) return undefined
	const hand = point.hand / Math.sqrt(point.leg.length2)
	const way = {x: hand * point.leg.dx, z: hand * point.leg.dz}
	return new Frame(
		{x: point.leg.x + point.leg.dx * point.t, z: point.leg.z + point.leg.dz * point.t},
		options.over ? way : {x: way.z, z: -way.x}
	)
}
// The first spot along the roads of a field, by the throw of its dice, where the kind that is due there can stand.
export function* waysideAt(land: Watershed, plot: Plot, isFree: Free) {
	const kinds = land.biomeAt(plot.i * FIELD + 20, plot.j * FIELD + 20).places.road
	// Neighbours along a road, whichever way it runs, never show the same.
	const nth = (((plot.i * 3 + plot.j * 2 + land.seed) % kinds.length) + kinds.length) % kinds.length
	function dice(k: number) {
		return scatter(plot.i, plot.j, land.seed + k)
	}
	// What stands anywhere must not follow whatever did not fit: each field tries the rest in an order of its own.
	const stride = dice(620) < 0.5 ? 1 : Number.decrement(kinds.length)
	const shelf = land.shoulders.of(plot.i, plot.j)
	yield
	const legs = Array.filter(plot.roads, leg => Option.isNone(leg.spans) && leg.length2 > 9)
	if (Array.isReadonlyArrayEmpty(legs)) return Option.none<Wayside>()

	for (const k of Array.range(0, Number.decrement(kinds.length * TRIES))) {
		const kind = kinds[(nth + stride * Math.floor(k / TRIES)) % kinds.length] ?? kinds[0]
		const isOver = Array.contains(OVER, kind)
		// Poles stand on both sides.
		const middle = isOver || kind === 'poles' ? 0 : 5
		const built = pipe(
			Option.fromUndefinedOr(beside(k, {dice, legs, shelf}, {over: isOver})),
			Option.map(frame => ({frame, x: frame.east(0, middle), z: frame.south(0, middle)})),
			Option.filter(at => isFree(at.x, at.z, 7)),
			Option.map(at => {
				const m = new Bank(land, at.frame, [plot.i, plot.j, land.seed + 640])
				BUILDERS[kind](m, (u, v) => land.read(at.frame.east(u, v), at.frame.south(u, v), 'bed'))
				return {fits: m.fits, solids: m.solids, stamps: m.stamps, x: at.x, z: at.z}
			})
		)
		yield
		const stood = Option.filter(
			built,
			one => one.fits && Array.every(one.solids, solid => stands(land, plot, solid, one.solids[0] ?? solid))
		)
		if (Option.isSome(stood)) return stood
	}
	return Option.none<Wayside>()
}
