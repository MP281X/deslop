// The foundry's triangles taken two by two again, and which edges of each face are sharp enough to be drawn.
import {Array, MutableHashMap, MutableRef, Number, Option, Tuple, pipe} from 'effect'

import type {Mass} from './foundry-mass.ts'
import {add, between, distance, unit} from './vectors.ts'

import type {Vec3} from '#rules/math.ts'

// How far it is to an edge that is none.
export const NO_EDGE = 160

export type Face = {
	readonly corners: readonly number[]
	readonly middle: Vec3
	readonly normal: Vec3
	readonly piece: number
	readonly places: Array.NonEmptyReadonlyArray<Vec3>
	readonly triangle: number
	readonly wear: number
}

export function dot(a: Vec3, b: Vec3) {
	const [x, y, z] = a
	return x * b[0] + y * b[1] + z * b[2]
}

// Puts one more into the list of a key.
export function addTo<Value>(
	lists: MutableHashMap.MutableHashMap<number, readonly Value[]>,
	key: number,
	value: Value
) {
	MutableHashMap.set(
		lists,
		key,
		lists.pipe(MutableHashMap.get(key), Option.match({onNone: () => [value], onSome: Array.append(value)}))
	)
}

// The first few of a list that keep their distance from those before them.
export function chosen<Value>(values: readonly Value[], most: number, isClose: (one: Value, other: Value) => boolean) {
	const kept = MutableRef.make(Array.empty<Value>())
	for (const value of values) {
		if (kept.current.length < most && !Array.some(kept.current, one => isClose(one, value))) {
			MutableRef.set(kept, Array.append(kept.current, value))
		}
	}
	return kept.current
}

export function nearest(value: number) {
	return Math.floor(value + 0.5)
}

// The first and the second corner, and the third with the last: of a triangle that is the third twice.
export function endsOf(places: Array.NonEmptyReadonlyArray<Vec3>) {
	const [first, second = first, third = second, last = third] = places
	return Tuple.make(first, second, third, last)
}

// How long the edges are that leave the first corner.
export function sizeOf(places: Array.NonEmptyReadonlyArray<Vec3>) {
	return Tuple.make(distance(places[0], endsOf(places)[1]), distance(places[0], Array.lastNonEmpty(places)))
}

// Both triangles of a face with four corners follow each other.
export function facesOf(solid: Mass) {
	return Array.getSomes(
		Array.makeBy(solid.count, triangle => {
			const first = solid.corner(triangle)
			const next = Number.increment(triangle)
			const isFour =
				next < solid.count &&
				solid.corner(next) === first &&
				solid.corner(next, 1) === first + 2 &&
				solid.corner(next, 2) === first + 3
			// The second half of the face before it.
			if (triangle > 0 && solid.corner(Number.decrement(triangle)) === first) return Option.none()
			const corners = Array.makeBy(isFour ? 4 : 3, index => first + index)
			const places = Array.map(corners, corner => solid.place(corner))
			const [a, b, c, d] = endsOf(places)
			return Option.some({
				corners,
				middle: between(between(a, b, 0.5), between(c, d, 0.5), 0.5),
				normal: solid.normal(first),
				piece: solid.piece(first),
				places,
				triangle,
				wear: solid.wear(first)
			} satisfies Face)
		})
	)
}

function edgesOf(face: Face) {
	return Array.map(face.places, (from, index) => ({from, to: face.places[Number.increment(index)] ?? face.places[0]}))
}

// Every edge with the faces that share it.
export class Edges {
	private readonly names = MutableHashMap.empty<number, number>()
	private readonly shared = MutableHashMap.empty<number, readonly Face[]>()

	constructor(faces: readonly Face[]) {
		for (const face of faces) {
			for (const edge of edgesOf(face)) {
				addTo(this.shared, this.key(edge.from, edge.to), face)
			}
		}
	}

	private number(at: Vec3) {
		// Corners within two centimetres are one.
		const name = Array.reduce(at, 0, (sum, value) => sum * 65_536 + nearest(value * 50) + 32_768)
		return this.names.pipe(
			MutableHashMap.get(name),
			Option.getOrElse(() => {
				const next = MutableHashMap.size(this.names)
				MutableHashMap.set(this.names, name, next)
				return next
			})
		)
	}

	private key(from: Vec3, to: Vec3) {
		const a = this.number(from)
		const b = this.number(to)
		return Number.min(a, b) * 1_048_576 + Number.max(a, b)
	}

	private isBend(face: Face, key: number) {
		return this.shared.pipe(
			MutableHashMap.get(key),
			Option.exists(Array.some(other => other.triangle !== face.triangle && dot(other.normal, face.normal) > 0.78))
		)
	}

	// From each corner of a face to each of its edges in metres. One that only bends does not count.
	rims(face: Face) {
		const edges = Array.map(edgesOf(face), one => {
			const along = add(one.to, one.from, -1)
			return {
				from: one.from,
				isSharp: Math.hypot(...along) >= 0.05 && !this.isBend(face, this.key(one.from, one.to)),
				way: unit(along)
			}
		})
		return Array.map(face.places, corner =>
			Array.makeBy(4, index =>
				pipe(
					Array.get(edges, index),
					Option.filter(edge => edge.isSharp),
					Option.match({
						onNone: () => NO_EDGE,
						onSome: edge => {
							const off = add(corner, edge.from, -1)
							const along = dot(off, edge.way)
							return Math.sqrt(Number.max(0, dot(off, off) - along * along))
						}
					})
				)
			)
		)
	}
}
