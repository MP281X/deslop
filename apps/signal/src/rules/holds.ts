// What the hook can bite: whatever is solid, on any face of it, the boughs of a tree and the floor. Nothing is placed or
// marked for it. Where it bites travels as a place, and server and page read the same hold from it.
import {Array, Number, Option, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import type {Land} from './land.ts'
import {clamp, larger} from './math.ts'
import type {Solid} from './solid.ts'
import {Way} from './solid.ts'
import {structureOf} from './structures.ts'
import {Vec} from './vector.ts'

// Metres off the stone: a rope wants two centimetres of room.
const OFF = 0.03
// The steps of a place on the wire, and how many until they begin again: 64 metres each way.
const ACROSS = {count: 256, size: 0.25}
const UPWARD = {count: 128, size: 0.5}
// How far what was asked for may lie from what is there.
const MEANT = 0.6
// A bough reaches so far from its trunk, and where a crown has them: shares of the height of the tree.
const BOUGH = 9
const CROWN = {from: 0.5, to: 0.84, wide: 0.24}

// A tree grows from one round trunk. The legs of a giant are as solid and as bare as walls.
function hasCrown(solid: Solid) {
	return structureOf(solid).sort === 'tree' && solid.radius > 0
}

// The nearest a hook gets on it to some place: out in a crown the rope hangs clear of the trunk.
export function biteOn(solid: Solid, to: Vec, out: Vec, way: Way) {
	if (!hasCrown(solid)) {
		const d = solid.gap(to.x, to.y, to.z, way).d
		return out.put(to.x + way.x * (OFF - d), to.y + way.y * (OFF - d), to.z + way.z * (OFF - d))
	}
	const high = solid.y1 - solid.y0
	const x = to.x - solid.centre.x
	const z = to.z - solid.centre.z
	const far = larger(exactHypot(x, z), 0.01)
	const y = clamp(to.y, solid.y0 + high * CROWN.from, solid.y0 + high * CROWN.to)
	const wide = (high * CROWN.wide) / far
	return out.put(solid.centre.x + x * wide, y, solid.centre.z + z * wide)
}

export function isBiteable(solid: Solid) {
	return structureOf(solid).hides
}

// The floor there, a roof or the bare ground, and dry.
export function floorBite(land: Land, x: number, z: number, high: number) {
	const y = land.floor(x, z, high)
	return y > -Infinity && y < Infinity && land.water(x, z) < y ? Option.some(new Vec(x, y + 0.05, z)) : Option.none()
}

function step(value: number, by: typeof ACROSS) {
	return ((Number.round(value / by.size, 0) % by.count) + by.count) % by.count
}

// Nearest to where he is: only the last metres travel.
function back(nth: number, by: typeof ACROSS, near: number) {
	const whole = by.size * by.count
	const at = (nth % by.count) * by.size
	return at + Number.round((near - at) / whole, 0) * whole
}

export function codeOf(at: Vec) {
	return (step(at.x, ACROSS) * ACROSS.count + step(at.z, ACROSS)) * UPWARD.count + step(at.y, UPWARD)
}

// All that can be bitten about a place, the nearest first.
export function holdsAt(land: Land, meant: Vec, within = MEANT): readonly Vec[] {
	const way = new Way()
	return pipe(
		land.near(meant.x, meant.z, BOUGH),
		Array.filter(
			solid =>
				isBiteable(solid) &&
				solid.y1 > meant.y - within - BOUGH &&
				solid.beside(meant.x, meant.z, hasCrown(solid) ? BOUGH : within)
		),
		Array.map(solid => biteOn(solid, meant, new Vec(), way)),
		Array.appendAll(Option.toArray(floorBite(land, meant.x, meant.z, meant.y + within))),
		Array.filter(at => at.distance(meant) < within),
		Array.sortWith(at => at.distance(meant), Number.Order)
	)
}

// The place that was meant. It is there wherever he has come to since.
export function meantBy(from: Vec, code: number) {
	const flat = Math.floor(code / UPWARD.count)
	return new Vec(
		back(Math.floor(flat / ACROSS.count), ACROSS, from.x),
		back(code, UPWARD, from.y),
		back(flat, ACROSS, from.z)
	)
}
