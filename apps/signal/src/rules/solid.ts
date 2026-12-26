// Nothing walks through anything. Pure numbers: a standing capsule against capsules and boxes, and the way out.
import {Array, Function, Number, Option, Struct, Tuple, pipe} from 'effect'

import {segBox, segSeg} from './hits.ts'
import type {Capsule, OrientedBox} from './hits.ts'
import {add, clamp, dot, len, mul, sub} from './math.ts'
import type {Vec3} from './math.ts'

const EDGE = 0.005
const STILL: Vec3 = [0, 0, 0]

export type Things = {readonly boxes: readonly OrientedBox[]; readonly capsules: readonly Capsule[]}
type Overlap = {readonly deep: number; readonly way: Vec3}

// Most things are far away; a look at the balls around them costs next to nothing.
function isFar(body: Capsule, c: Vec3, reach: number) {
	const dx = (body.a[0] + body.b[0]) / 2 - c[0]
	const dy = (body.a[1] + body.b[1]) / 2 - c[1]
	const dz = (body.a[2] + body.b[2]) / 2 - c[2]
	const all = reach + body.r + Math.abs(body.b[1] - body.a[1]) / 2
	return dx * dx + dy * dy + dz * dz > all * all
}

function outOfCapsule(body: Capsule, thing: Capsule) {
	if (isFar(body, mul(add(thing.a, thing.b), 0.5), len(sub(thing.b, thing.a)) / 2 + thing.r)) {
		return Option.none<Overlap>()
	}
	const [d, x, y] = segSeg(body.a, body.b, thing.a, thing.b)
	const deep = body.r + thing.r - d
	if (deep <= EDGE) return Option.none<Overlap>()
	const way = sub(x, y)
	const l = len(way)
	return Option.some<Overlap>({deep, way: l > 1e-4 ? mul(way, 1 / l) : [1, 0, 0]})
}

function outOfBox(body: Capsule, box: OrientedBox) {
	if (isFar(body, box.c, Math.hypot(box.w, box.l, box.t))) return Option.none<Overlap>()
	const [d, x] = segBox(body.a, body.b, box)
	if (d >= body.r - EDGE) return Option.none<Overlap>()
	const v = sub(x, box.c)
	const sides = [Tuple.make(box.W, box.w), Tuple.make(box.A, box.l), Tuple.make(box.N, box.t)] as const
	if (d > 1e-4) {
		const way = Array.reduce(sides, v, (rest, side) =>
			sub(rest, mul(side[0], clamp(dot(v, side[0]), -side[1], side[1])))
		)
		return Option.some<Overlap>({deep: body.r - d, way: mul(way, 1 / len(way))})
	}
	// Right inside: the nearest face, judged from the middle of the body, so that a thin door has two sides.
	const middle = sub(mul(add(body.a, body.b), 0.5), box.c)
	return pipe(
		sides,
		Array.map(face => {
			const side = dot(middle, face[0]) < 0 ? -1 : 1
			return {deep: face[1] - side * dot(v, face[0]) + body.r, way: mul(face[0], side)} satisfies Overlap
		}),
		Array.reduce(Option.none<Overlap>(), (best, one) =>
			Option.exists(best, b => b.deep <= one.deep) ? best : Option.some(one)
		)
	)
}

function deeper(most: Option.Option<Overlap>, one: Option.Option<Overlap>) {
	return Option.exists(one, o => !Option.exists(most, m => m.deep >= o.deep)) ? one : most
}

function worst(body: Capsule, things: Things) {
	const inCapsules = Array.reduce(things.capsules, Option.none<Overlap>(), (most, thing) =>
		deeper(most, outOfCapsule(body, thing))
	)
	return Array.reduce(things.boxes, inCapsules, (most, box) => deeper(most, outOfBox(body, box)))
}

function moved(body: Capsule, by: Vec3) {
	return {a: add(body.a, by), b: add(body.b, by), r: body.r} satisfies Capsule
}

export function depth(body: Capsule, things: Things) {
	return Option.match(worst(body, things), {onNone: Function.constant(0), onSome: Struct.get('deep')})
}

// How far a body must move so that it touches and no longer overlaps. Who stands is pushed along the ground; only what is under the feet lifts.
export function solid(body: Capsule, things: Things) {
	const end = Array.reduce(Array.range(1, 4), STILL, by =>
		Option.match(worst(moved(body, by), things), {
			onNone: Function.constant(by),
			onSome: overlap => {
				if (overlap.way[1] >= 0.75) return add(by, overlap.way, overlap.deep)
				const l = Math.hypot(overlap.way[0], overlap.way[2])
				const flat: Vec3 = l > 0.05 ? [overlap.way[0] / l, 0, overlap.way[2] / l] : [1, 0, 0]
				return add(by, flat, Number.min(overlap.deep / Number.max(0.35, l), overlap.deep + 0.4))
			}
		})
	)
	return end === STILL ? Option.none<Vec3>() : Option.some(end)
}

// Wedged between two things: the nearest place around where it is free.
export function escape(body: Capsule, things: Things, canStand: (x: number, z: number) => boolean) {
	return Array.findFirst(Array.range(1, 18), ring => {
		const r = ring * 0.12
		const n = Number.max(8, Math.ceil(r * 14))
		return Array.findFirst(Array.range(0, Number.decrement(n)), i => {
			const by: Vec3 = [Math.sin((i / n) * Math.PI * 2) * r, 0, Math.cos((i / n) * Math.PI * 2) * r]
			return canStand(by[0], by[2]) && depth(moved(body, by), things) < 0.03 ? Option.some(by) : Option.none()
		})
	})
}
