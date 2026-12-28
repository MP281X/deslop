// Strokes and small stones that lie still, packed for the device: 64 bytes each, in squares of 5 m for stones or 10 m for strokes, and in each square
// first those that are seen from farthest.
import {Array, MutableHashMap, Number, Order, Struct, Tuple, pipe} from 'effect'

import {listAt} from './solids.ts'

import {leastOf, mostOf} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const WORDS = 16

export const STROKE_ROW = WORDS * 4

// What a stroke is, added up in its row.
export const Mark = {Again: 16, Drift: 64, Flat: 8, Foot: 4, IsFirst: 1, IsLast: 2, Sprout: 32, Twin: 32} as const

export type StillRow = {
	// What it can cover: its middle, and how far from there.
	readonly ball: readonly [number, number, number, number]
	readonly body: number
	readonly from: Vec3
	// Metres to which it is seen.
	readonly reach: number
	readonly seven: number
	// Up to sixteen, from -1 to 1.
	readonly small: readonly number[]
	readonly tail: readonly number[]
	readonly to: Vec3
	// Points it reaches to.
	readonly touches: readonly Vec3[]
}

export type StillPart = {
	readonly centre: Vec3
	readonly first: number
	readonly radius: number
	readonly reach: Float32Array<ArrayBuffer>
}

export type StillRows = {
	readonly balls: Float32Array<ArrayBuffer>
	readonly parts: readonly StillPart[]
	readonly rows: Float32Array<ArrayBuffer>
}

// From where to where points lie along one way of the world.
function spanOf(points: readonly Vec3[], axis: number) {
	const along = Array.map(points, point => point[axis] ?? 0)
	return Tuple.make(leastOf(along), mostOf(along))
}

export function packStill(list: readonly StillRow[], size = 10): StillRows {
	const squares = MutableHashMap.empty<number, StillRow[]>()
	for (const row of list) {
		const key =
			Math.floor(row.from[0] / size) * 8192 +
			Math.floor(row.from[2] / size) +
			(Math.floor(row.from[1] / size) + 64) * 67_108_864
		listAt(squares, key, row)
	}
	const buffer = new ArrayBuffer(list.length * STROKE_ROW)
	const floats = new Float32Array(buffer)
	const balls = new Float32Array(list.length * 4)
	const bytes = new Int8Array(buffer)
	const words = new Uint32Array(buffer)
	const sorted = pipe(
		MutableHashMap.values(squares),
		Array.fromIterable,
		Array.map(Array.sortWith(Struct.get('reach'), Order.flip(Order.Number)))
	)
	const firsts = Array.scan(sorted, 0, (first, square) => first + square.length)
	return {
		balls,
		parts: Array.map(sorted, (square, nth) => {
			const first = firsts[nth] ?? 0
			const touches = Array.flatMap(square, Struct.get('touches'))
			const x = spanOf(touches, 0)
			const y = spanOf(touches, 1)
			const z = spanOf(touches, 2)
			Array.forEach(square, (row, index) => {
				const at = (first + index) * WORDS
				balls.set(row.ball, at / 4)
				floats.set(row.from, at)
				words[at + 3] = row.body
				floats.set(row.to, at + 4)
				floats[at + 7] = row.seven
				bytes.set(
					Array.map(row.small, value => Number.round(value * 127, 0)),
					at * 4 + 32
				)
				floats.set(row.tail, at + 12)
			})
			return {
				centre: [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2],
				first,
				radius: Math.hypot(x[1] - x[0], y[1] - y[0], z[1] - z[0]) / 2 + 0.3,
				reach: Float32Array.from(Array.map(square, Struct.get('reach')))
			}
		}),
		rows: floats
	}
}
