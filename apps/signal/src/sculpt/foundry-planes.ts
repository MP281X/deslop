// Faces that lie in one plane and touch are one surface: it shares its bricks and its light, and has no line inside it.
import {Array, MutableHashMap, Number, Option, Order, Tuple, pipe} from 'effect'

import {Chain} from './foundry-chain.ts'
import {addTo, endsOf, nearest} from './foundry-faces.ts'
import type {Line} from './foundry-line.ts'
import {PIECE} from './foundry-mass.ts'
import type {Worn} from './foundry-wear.ts'
import {distance, scaled} from './vectors.ts'

import {add, cross, dot, unit} from '#hero/frames.ts'
import {between, clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const CELL = 1.5
const BESIDE = Array.makeBy(81, index =>
	Array.map([27, 9, 3, 1], size => Number.decrement(Math.floor(index / size) % 3))
)

export type Flat = readonly [number, number]
export type Outline = Array.NonEmptyReadonlyArray<Flat>

// A face as it lies in its plane.
export type Lying = {
	readonly area: number
	readonly face: Worn
	readonly high: Flat
	readonly low: Flat
	// Its place among the faces of its plane.
	readonly order: number
	readonly outline: Outline
}

export type Surface = {
	readonly far: number
	readonly id: number
	readonly kind: number
	// How far off the player it is at best, for how fine its light must be.
	readonly lit: number
	readonly lying: Array.NonEmptyReadonlyArray<Lying>
	readonly plane: Plane
	readonly wear: number
}

// Whether a place lies in an outline, or no farther outside it than `pad`.
export function isInside(outline: Outline, x: number, y: number, pad: number) {
	const sides = Array.map(outline, (to, index) => {
		const from = outline[Number.decrement(index)] ?? Array.lastNonEmpty(outline)
		const long = Math.hypot(to[0] - from[0], to[1] - from[1])
		if (long < 1e-5) return 0
		const off = ((to[0] - from[0]) * (y - from[1]) - (to[1] - from[1]) * (x - from[0])) / long
		return Math.abs(off) <= pad ? 0 : Math.sign(off)
	})
	return !(Array.contains(sides, 1) && Array.contains(sides, -1))
}

function axesOf(normal: Vec3) {
	if (Math.abs(normal[1]) > 0.7) {
		const right = unit(add([1, 0, 0], normal, -normal[0]))
		const up = cross(right, normal)
		return Tuple.make(right, up[2] < 0 ? scaled(up, -1) : up)
	}
	const long = Math.hypot(normal[0], normal[2])
	const right: Vec3 = [normal[2] / long, 0, -normal[0] / long]
	const up = cross(normal, right)
	return Tuple.make(right, up[1] < 0 ? scaled(up, -1) : up)
}

export class Plane {
	readonly normal: Vec3
	readonly off: number
	readonly right: Vec3
	readonly up: Vec3
	worn: readonly Worn[] = []
	private readonly cells = MutableHashMap.empty<number, readonly Lying[]>()

	constructor(normal: Vec3, off: number) {
		this.normal = normal
		this.off = off
		const [right, up] = axesOf(normal)
		this.right = right
		this.up = up
	}

	holds(face: Worn, long: number) {
		return (
			dot(this.normal, face.normal) / long > 0.9998 &&
			Array.every(face.places, at => Math.abs(dot(this.normal, at) - this.off) < 0.012)
		)
	}

	laid(at: Vec3) {
		return [dot(at, this.right), dot(at, this.up)] satisfies Flat
	}

	// The other way round.
	place(x: number, y: number) {
		return add(add(scaled(this.right, x), this.up, y), this.normal, this.off)
	}

	// The faces that may lie at a place.
	close(x: number, y: number) {
		return this.cells.pipe(
			MutableHashMap.get(Math.floor(x / CELL) * 100_003 + Math.floor(y / CELL)),
			Option.getOrElse(Array.empty<Lying>)
		)
	}

	private lay(face: Worn, order: number) {
		const outline = Array.map(face.places, at => this.laid(at))
		const area = Array.reduce(outline, 0, (sum, from, index) => {
			const to = outline[Number.increment(index)] ?? outline[0]
			return sum + from[0] * to[1] - from[1] * to[0]
		})
		const across = Array.map(outline, one => one[0])
		const over = Array.map(outline, one => one[1])
		const lying: Lying = {
			area: Math.abs(area) / 2,
			face,
			high: [Array.max(across, Order.Number), Array.max(over, Order.Number)],
			low: [Array.min(across, Order.Number), Array.min(over, Order.Number)],
			order,
			outline
		}
		forRange(
			Math.floor((lying.low[0] - 0.02) / CELL),
			Number.increment(Math.floor((lying.high[0] + 0.02) / CELL)),
			x => {
				forRange(
					Math.floor((lying.low[1] - 0.02) / CELL),
					Number.increment(Math.floor((lying.high[1] + 0.02) / CELL)),
					y => {
						addTo(this.cells, x * 100_003 + y, lying)
					}
				)
			}
		)
		return lying
	}

	// Its faces in groups that touch and wear the same.
	groups() {
		const lying = Array.map(this.worn, (face, order) => this.lay(face, order))
		const chain = new Chain<number>()
		for (const cell of MutableHashMap.values(this.cells)) {
			Array.forEach(cell, (a, index) => {
				for (const b of Array.drop(cell, Number.increment(index))) {
					if (
						Array.every(
							[0, 1] as const,
							axis => a.low[axis] < b.high[axis] + 0.015 && b.low[axis] < a.high[axis] + 0.015
						) &&
						a.face.wear === b.face.wear &&
						a.face.kind === b.face.kind
					) {
						chain.join(a.order, b.order)
					}
				}
			})
		}
		const groups = MutableHashMap.empty<number, readonly Lying[]>()
		for (const one of lying) addTo(groups, chain.root(one.order), one)
		return groups.pipe(MutableHashMap.values, Array.fromIterable, Array.filter(Array.isReadonlyArrayNonEmpty))
	}
}

// What moves lies in planes of its own.
function moveOf(piece: number) {
	if (piece === PIECE.wheel) return 1
	return piece === PIECE.hoist ? 2 : 0
}

// Planes by the way they look and how far off they are, both rounded: one just past a border is found in the next.
class Planes {
	private readonly buckets = MutableHashMap.empty<number, readonly Plane[]>()

	// The plane a face lies in, made if there is none.
	of(face: Worn) {
		const long = Math.hypot(...face.normal)
		const off = dot(face.normal, face.middle) / long
		const depth = Math.floor(off * 10)
		const move = moveOf(face.piece)
		const flat = Array.map(face.normal, value => nearest((value / long) * 40))
		function keyFor(beside: readonly number[]) {
			return (
				(Array.reduce(flat, 0, (sum, value, axis) => sum * 128 + value + (beside[axis] ?? 0) + 64) * 65_536 +
					depth +
					(beside[3] ?? 0) +
					32_768) *
					3 +
				move
			)
		}
		return pipe(
			BESIDE,
			Array.findFirst(beside =>
				this.buckets.pipe(
					MutableHashMap.get(keyFor(beside)),
					Option.flatMap(Array.findFirst(plane => plane.holds(face, long)))
				)
			),
			Option.getOrElse(() => {
				const plane = new Plane(scaled(face.normal, 1 / long), off)
				addTo(this.buckets, keyFor([0, 0, 0, 0]), plane)
				return plane
			})
		)
	}
}

// Places spread over a face, at most four metres apart.
function samples(face: Worn) {
	const [a, b, c, d] = endsOf(face.places)
	const steps = clamp(Math.ceil(distance(a, c) / 4), 1, 12)
	const shares = Array.makeBy(Number.increment(steps) ** 2, index =>
		Tuple.make(Math.floor(index / Number.increment(steps)) / steps, (index % Number.increment(steps)) / steps)
	)
	return face.places.length === 4
		? Array.map(shares, share => between(between(a, b, share[0]), between(d, c, share[0]), share[1]))
		: pipe(
				shares,
				Array.filter(share => share[0] + share[1] <= 1),
				Array.map(share => add(add(a, add(b, a, -1), share[0]), add(c, a, -1), share[1]))
			)
}

export function surfacesOf(faces: readonly Worn[], line: Line) {
	const planes = new Planes()
	return pipe(
		faces,
		Array.map(face => {
			const plane = planes.of(face)
			plane.worn = [...plane.worn, face]
			return plane
		}),
		Array.filter((plane, index) => plane.worn[0] === faces[index]),
		Array.flatMap(plane => Array.map(plane.groups(), lying => ({lying, plane}))),
		Array.map((it, id) => {
			const off = {far: 9e9, lit: 9e9}
			for (const one of it.lying) {
				for (const at of samples(one.face)) {
					const away = line.near(at[0], at[2], 9).away
					const far = Math.hypot(Number.max(0, away - 4.5), Number.max(0, at[1] - 7), Number.max(0, -5 - at[1]))
					const lit = Math.hypot(Number.max(0, away - 4), Number.max(0, at[1] - 4), Number.max(0, -1 - at[1]) * 1.7)
					off.far = Number.min(off.far, far)
					off.lit = Number.min(off.lit, lit)
				}
			}
			const found = it.lying[0].face
			return {
				far: off.far,
				id,
				kind: found.kind,
				lit: off.lit,
				lying: it.lying,
				plane: it.plane,
				wear: found.wear
			} satisfies Surface
		})
	)
}
