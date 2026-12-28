// What is small on the glass needs fewer corners. Every corner costs, and so does every edge a triangle has inside a drop
// of paint: a ball of 108 triangles five pixels wide is painted four times over. So balls and drums, drawn by the hundred,
// have a second shape that is taken below `px`, their half size in pixels.
import {Array, MutableHashMap, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import type {BlockModel} from './pack.ts'
import {moved, scaled, unit} from './triple.ts'

import {forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDES: readonly Vec3[] = [
	[0, 11, 5],
	[0, 5, 1],
	[0, 1, 7],
	[0, 7, 10],
	[0, 10, 11],
	[1, 5, 9],
	[5, 11, 4],
	[11, 10, 2],
	[10, 7, 6],
	[7, 1, 8],
	[3, 9, 4],
	[3, 4, 2],
	[3, 2, 6],
	[3, 6, 8],
	[3, 8, 9],
	[4, 9, 5],
	[2, 4, 11],
	[6, 2, 10],
	[8, 6, 7],
	[9, 8, 1]
]
const GOLDEN = (1 + Math.sqrt(5)) / 2
const TIPS: readonly Vec3[] = [
	[-1, GOLDEN, 0],
	[1, GOLDEN, 0],
	[-1, -GOLDEN, 0],
	[1, -GOLDEN, 0],
	[0, -1, GOLDEN],
	[0, 1, GOLDEN],
	[0, -1, -GOLDEN],
	[0, 1, -GOLDEN],
	[GOLDEN, 0, -1],
	[GOLDEN, 0, 1],
	[-GOLDEN, 0, -1],
	[-GOLDEN, 0, 1]
]

// `of` is the shape it stands for.
export type LowShape = BlockModel & {readonly of: number; readonly px: number}

// Their corners run the other way round, as those of the full shapes do.
function modelOf(corners: readonly (readonly number[])[], index: readonly number[]) {
	return {
		edges: new Float32Array(),
		i: Uint16Array.from(Array.reverse(index)),
		v: Float32Array.from(Array.flatten(corners))
	} satisfies BlockModel
}

function ball(cuts: number, size: number) {
	const points = Array.map(TIPS, unit)
	const sides = MutableRef.make(SIDES)
	forRange(0, cuts, () => {
		const halves = MutableHashMap.empty<number, number>()
		function between(a: number, b: number) {
			const key = smaller(a, b) * 999 + larger(a, b)
			return pipe(
				halves,
				MutableHashMap.get(key),
				Option.getOrElse(() => {
					const made = points.length
					points[made] = unit(moved(points[a] ?? [0, 0, 0], points[b] ?? [0, 0, 0], 1))
					MutableHashMap.set(halves, key, made)
					return made
				})
			)
		}
		sides.current = Array.flatMap(sides.current, side => {
			const [a, b, c] = side
			const x = between(a, b)
			const y = between(b, c)
			const z = between(c, a)
			return [
				[a, x, z],
				[b, y, x],
				[c, z, y],
				[x, y, z]
			] satisfies readonly Vec3[]
		})
	})
	return modelOf(
		Array.map(points, point => [
			...scaled(point, size),
			...point,
			Math.atan2(point[2], point[0]) / (2 * Math.PI) + 0.5,
			point[1] * 0.5 + 0.5
		]),
		Array.flatten(sides.current)
	)
}

function drum(count: number) {
	const radius = 0.5 / Math.cos(Math.PI / count) ** 0.5
	const wall = Array.flatMap(Array.range(0, count), nth => {
		const x = Math.cos((nth / count) * 2 * Math.PI)
		const z = Math.sin((nth / count) * 2 * Math.PI)
		return Array.map([-0.5, 0.5], y => [x * radius, y, z * radius, x, 0, z, nth / count, y + 0.5])
	})
	const lids = Array.flatMap([-0.5, 0.5], y =>
		Array.makeBy(count, nth => {
			const angle = (nth / count) * 2 * Math.PI
			return [Math.cos(angle) * radius, y, Math.sin(angle) * radius, 0, y * 2, 0, 0.5, 0.5]
		})
	)
	const around = Array.flatMap(Array.range(0, Number.decrement(count)), nth => {
		const at = 2 * nth
		return [at, Number.increment(at), at + 3, at, at + 3, at + 2]
	})
	const fans = Array.flatMap([0, 1], side => {
		const first = wall.length + side * count
		return Array.flatMap(Array.range(1, count - 2), nth => {
			const at = first + nth
			return side === 1 ? [first, Number.increment(at), at] : [first, at, Number.increment(at)]
		})
	})
	return modelOf([...wall, ...lids], [...around, ...fans])
}

export function lowShapes(models: readonly BlockModel[]): readonly LowShape[] {
	return Array.filter(
		[
			{...drum(7), of: 1, px: 9},
			{...ball(0, 0.54), of: 3, px: 10},
			{...drum(12), of: 29, px: 30},
			{...ball(1, 0.51), of: 30, px: 32}
		],
		low => Predicate.isNotUndefined(models[low.of])
	)
}
