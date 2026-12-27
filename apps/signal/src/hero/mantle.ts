// The sheet of the cloak: a raised pleat in the middle, two swept tails on either side, smaller ones below them, and a curling, singed lip.
import {Array, Function, Number, Schema, Struct, Tuple} from 'effect'

import {BufferGeometry, Float32BufferAttribute} from 'three'

import file from './mantle.json' with {type: 'json'}
import {joinPatches, patchOf} from './patch.ts'
import type {Patch} from './patch.ts'

import {clamp, forRange} from '#rules/math.ts'

const WIDTH = 18
const HEIGHT = 19
// The four tails share their seams above this row.
const SEAM = 8
const VALANCE = {columns: 7, rows: 12}
// Cells that are missing.
const TEARS = [
	{column: 16, face: 2, row: 15},
	{column: 6, face: 0, row: 17},
	{column: 10, face: 3, row: 17}
]
// Only the fronts have seams.
const PLAIN = [0, 0, 0, 0] as const
// Pixels of a side of the painted sheet.
const PAGE = 2048

const Lengths = Schema.Array(Schema.Finite)
// How far down each edge reaches: of the fronts, the four tails and the loose valances.
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the sheet needs it before anything is drawn.
const ENDS = Schema.decodeSync(Schema.Struct({fronts: Lengths, tails: Schema.Array(Lengths), valances: Lengths}))(file)

type Point = {
	// Across and down the sheet from 0 to 1, metres off it, and which tail.
	readonly cloth: readonly [number, number, number, number]
	// 0 at a torn edge, how singed, and whether it lies below or folds in.
	readonly crease: readonly [number, number, number]
	// Only of the fronts: which side, across, down, and how high the ridge.
	readonly seams: readonly [number, number, number, number]
	readonly uv: readonly [number, number]
}

type Place = {
	// Along the tail's own width, and down its own length.
	readonly across: number
	readonly crease: readonly [number, number, number]
	readonly down: number
	readonly face: number
	readonly u: number
	readonly v: number
}

function bell(x: number) {
	return Math.exp(-x * x)
}

function paintAt(place: Place) {
	const isUnder = place.crease[2] === 1
	const x = isUnder ? 0.385 + 0.044 * (place.face % 2) + 0.052 * place.across : clamp((7 * place.u + 0.82) / 8.64)
	const upper = place.v < 0.5 ? place.v * 1.12 + 0.034 : 0.594 + place.down * 0.402
	const y = isUnder ? 0.48 + place.down * 0.3 : upper
	return Tuple.make((644 + (1 - x) * 912) / PAGE, (915 + y * 910 + place.crease[2] * 4) / PAGE)
}

function layAt(place: Place) {
	const v: number = place.v
	const w = Number.decrement(place.u * 2)
	const far = Math.abs(w)
	const lift =
		(0.35 + 0.65 * Number.min(1, v * 3)) *
			(0.011 +
				0.055 * bell((far - 0.41 + 0.12 * v) / 0.23) +
				0.049 * bell((far - 0.83 + 0.07 * v) / 0.132) +
				0.012 * Math.sin(17 * w + 2 * v) +
				0.012 * Math.cos(35 * v - 8 * far) * Math.exp(-12 * v)) +
		0.012 * place.crease[1] +
		0.038 * Math.sin(7 * v) * v * w -
		place.crease[2] * 0.045
	return {cloth: [place.u, v, lift, place.face], crease: place.crease, seams: PLAIN, uv: paintAt(place)} satisfies Point
}

function spanOf(face: number) {
	return {from: face === 0 ? 0 : 2 * face - 0.5, to: face === 3 ? 7 : 2 * face + 1.5}
}

function isTear(face: number, column: number, row: number) {
	return Array.some(TEARS, tear => tear.face === face && tear.row === row && tear.column === column)
}

function besideTear(face: number, column: number, row: number) {
	return (
		isTear(face, column, row) ||
		isTear(face, Number.decrement(column), row) ||
		isTear(face, column, Number.decrement(row)) ||
		isTear(face, Number.decrement(column), Number.decrement(row))
	)
}

// The outer edges of the first and last tail swing out.
function swayOf(face: number, across: number, row: number) {
	const way = face === 0 ? Number.decrement(across) : across
	if (face !== 0 && face !== 3) return 0
	return (0.05 + 0.47 * Math.sin((Math.PI * row) / HEIGHT)) * Number.min(1, row / 6) * way
}

// Loose pieces at the sides that catch the light in front of the dark lining, with a tip of their own in profile.
function valanceOf(side: number) {
	return patchOf<Point>({
		columns: VALANCE.columns,
		cut: 'tails',
		isHole: Function.constFalse,
		pointAt: (column, row) => {
			const across = column / VALANCE.columns
			const down = row / VALANCE.rows
			const out = side === 1 ? 1 - across : across
			const end = ENDS.valances[Number.round(out * VALANCE.columns, 0)] ?? 0
			const swing = 0.85 * down + 0.29 * Math.sin(down * 3.32) + 0.34 * down * down * down
			const u = (out * 1.58 - 0.18 - swing) / 7
			const isEdge = column === 0 || column === VALANCE.columns || row === VALANCE.rows
			return {
				cloth: [
					side === 1 ? 1 - u : u,
					0.084 + down * (end - 0.084),
					-0.014 + 0.009 * Math.sin(out * 7.7 + down * 5.1),
					side === 1 ? 3 : 0
				],
				crease: [isEdge ? 0 : 1, Number.max(0, (row - 10) / 2), 0],
				seams: PLAIN,
				uv: [
					(653 + (0.04 + 0.195 * out + (side === 1 ? 0 : 0.705)) * 896) / PAGE,
					(931 + 896 * (0.15 + 0.845 * down)) / PAGE
				]
			}
		},
		rows: VALANCE.rows
	})
}

// The fronts are folded into the gap between upper arm and chest, and stay sewn there as the feet pass.
function frontOf(side: number) {
	return patchOf<Point>({
		columns: WIDTH,
		cut: 'fronts',
		isHole: Function.constFalse,
		pointAt: (column, row) => {
			const u = column / WIDTH
			const down = row / 16
			const v = down * (ENDS.fronts[column] ?? 0)
			const ridge = 0.043 * Math.sin(2.4 * Math.PI * u - 1.23 * v) + 0.019 * Math.cos(4.5 * Math.PI * u - 0.2 * v)
			const isEdge = column === 0 || column === WIDTH || row === 16
			return {
				cloth: [((side < 0 ? 1.39 : 5.61) - side * (0.07 - 1.6 * u)) / 7, v, 0.006 + ridge * 0.52, side < 0 ? 0 : 3],
				crease: [isEdge ? 0 : 1, Number.max(0, 1 - (16 - row) / 1.44), 0],
				seams: [side, u, v, ridge],
				uv: [
					(644 + 912 * (side < 0 ? 0.747 + u * 0.242 : 0.254 - u * 0.244)) / PAGE,
					(912 + (down * 0.98 + 0.013) * 916) / PAGE
				]
			}
		},
		rows: 16
	})
}

// Across and down the sheet and off it, from one point to another.
function apart(cloth: Float32Array, from: number, to: number) {
	return Tuple.make(
		(cloth[4 * to] ?? 0) - (cloth[4 * from] ?? 0),
		(cloth[Number.increment(4 * to)] ?? 0) - (cloth[Number.increment(4 * from)] ?? 0),
		(cloth[4 * to + 2] ?? 0) - (cloth[4 * from + 2] ?? 0)
	)
}

// How steep the folds are at every point, from the lift of the points around it.
function slopesOf(cloth: Float32Array, faces: readonly number[]) {
	const count = cloth.length / 4
	const slopes = new Float32Array(2 * count)
	const weights = new Float32Array(count)
	for (const face of Array.chunksOf(faces, 3)) {
		const one = apart(cloth, face[0], face[1] ?? 0)
		const two = apart(cloth, face[0], face[2] ?? 0)
		const size = one[0] * two[1] - two[0] * one[1]
		const weight = Math.abs(size)
		if (weight >= 1e-9) {
			const across = (one[2] * two[1] - two[2] * one[1]) / size
			const down = (one[0] * two[2] - two[0] * one[2]) / size
			for (const corner of face) {
				slopes[2 * corner] = (slopes[2 * corner] ?? 0) + across * weight
				slopes[Number.increment(2 * corner)] = (slopes[Number.increment(2 * corner)] ?? 0) + down * weight
				weights[corner] = (weights[corner] ?? 0) + weight
			}
		}
	}
	forRange(0, count, index => {
		const weight = weights[index] ?? 0
		if (weight === 0) return
		slopes[2 * index] = (slopes[2 * index] ?? 0) / weight
		slopes[Number.increment(2 * index)] = (slopes[Number.increment(2 * index)] ?? 0) / weight
	})
	return slopes
}

export function mantleGeometry() {
	const sheet: Patch<Point> = joinPatches([
		...Array.flatMap([0, 1, 2, 3], face => {
			const span = spanOf(face)
			return [
				patchOf<Point>({
					columns: WIDTH,
					cut: 'tails',
					isHole: (column, row) => isTear(face, column, row),
					pointAt: (column, row) => {
						const across = column / WIDTH
						const down = Number.max(0, (row - SEAM) / (HEIGHT - SEAM))
						const isOuter = (face === 0 && column === 0) || (face === 3 && column === WIDTH)
						const isLoose = (column === 0 || column === WIDTH) && (row > SEAM || isOuter)
						const rag = isLoose && row > 14 ? 0.06 * Math.sin(row * 4.52 + face) * down : 0
						const u =
							(span.from +
								across * (span.to - span.from) +
								rag +
								down * 0.026 * Math.sin(4 * across + row * 1.903) +
								down * (across - 0.5) * 0.49 +
								swayOf(face, across, row)) /
							7
						const end = ENDS.tails[face]?.[column] ?? 0
						const isEdge = isLoose || row === HEIGHT || besideTear(face, column, row)
						const singed = Number.max(0, 1 - (HEIGHT - row) / (2.55 + 0.83 * Math.sin(56 * across + face)))
						return layAt({
							across,
							crease: [isEdge ? 0 : 1, singed, 0],
							down,
							face,
							u,
							v: row <= SEAM ? row / 16 : 0.5 + down * (end - 0.5)
						})
					},
					rows: HEIGHT
				}),
				// The smaller tails below, seen through the tears.
				patchOf<Point>({
					columns: 16,
					cut: 'tails',
					isHole: Function.constFalse,
					pointAt: (column, row) => {
						const across = column / 16
						const down = row / 8
						const v =
							0.51 +
							down *
								(0.475 -
									0.109 * Math.abs(Math.sin((Math.PI * column) / 16)) -
									0.014 * Math.sin(column * 1.74 + face) -
									0.019 * Math.cos(column * 3.1))
						return layAt({
							across,
							crease: [column > 0 && column < 16 && row < 8 ? 1 : 0, 0, 1],
							down,
							face,
							u: (span.from + across * (span.to - span.from) + down * (across - 0.5) * 0.49) / 7,
							v: Number.min(0.967, v)
						})
					},
					rows: 8
				})
			]
		}),
		valanceOf(0),
		valanceOf(1),
		frontOf(-1),
		frontOf(1)
	])
	const cloth = new Float32Array(Array.flatMap(sheet.points, Struct.get('cloth')))
	const geometry = new BufferGeometry()
	geometry.setAttribute('cloth', new Float32BufferAttribute(cloth, 4))
	geometry.setAttribute('crease', new Float32BufferAttribute(Array.flatMap(sheet.points, Struct.get('crease')), 3))
	geometry.setAttribute('fold', new Float32BufferAttribute(slopesOf(cloth, sheet.faces), 2))
	geometry.setAttribute('seams', new Float32BufferAttribute(Array.flatMap(sheet.points, Struct.get('seams')), 4))
	geometry.setAttribute('uv', new Float32BufferAttribute(Array.flatMap(sheet.points, Struct.get('uv')), 2))
	geometry.setIndex([...sheet.faces])
	return geometry
}
