// All triangles of the foundry in one list, once every part of it stands.
import {Array, Function, Number, Tuple} from 'effect'

import {STRIDE} from './foundry-clay.ts'
import type {Clay} from './foundry-clay.ts'

import type {Vec3} from '#rules/math.ts'

// Which part a corner belongs to: both that move, and those the light or the ink treats apart.
export const PIECE = {ground: 0, hoist: 4, kit: 2, tools: 5, wheel: 3, yard: 1} as const

export type Part = {readonly clay: Clay; readonly piece: number}

export class Mass {
	readonly corners: Float32Array | Float64Array
	readonly pieces: Uint8Array
	readonly triangles: Uint32Array

	constructor(corners: Float32Array | Float64Array, pieces: Uint8Array, triangles: Uint32Array) {
		this.corners = corners
		this.pieces = pieces
		this.triangles = triangles
	}

	static of(parts: readonly Part[]) {
		const corners = new Float64Array(Number.sumAll(Array.map(parts, part => part.clay.corners.length)))
		const pieces = new Uint8Array(corners.length / STRIDE)
		const triangles = new Uint32Array(Number.sumAll(Array.map(parts, part => part.clay.triangles.length)))
		const start = {corner: 0, triangle: 0}
		for (const part of parts) {
			const first = start.corner
			corners.set(part.clay.corners.plain(), first * STRIDE)
			pieces.set(new Uint8Array(part.clay.count).map(Function.constant(part.piece)), first)
			triangles.set(
				part.clay.triangles.plain().map(corner => corner + first),
				start.triangle
			)
			start.corner += part.clay.count
			start.triangle += part.clay.triangles.length
		}
		return new Mass(corners, pieces, triangles)
	}

	// As the light and the graphics chip count: to seven digits.
	static rough(mass: Mass) {
		return new Mass(new Float32Array(mass.corners), mass.pieces, mass.triangles)
	}

	get count() {
		return this.triangles.length / 3
	}

	// One number of a corner, by its place in the row.
	value(corner: number, index: number) {
		return this.corners[corner * STRIDE + index] ?? 0
	}

	place(corner: number) {
		return [this.value(corner, 0), this.value(corner, 1), this.value(corner, 2)] satisfies Vec3
	}

	normal(corner: number) {
		return [this.value(corner, 3), this.value(corner, 4), this.value(corner, 5)] satisfies Vec3
	}

	wear(corner: number) {
		return this.value(corner, 6)
	}

	piece(corner: number) {
		return this.pieces[corner] ?? PIECE.ground
	}

	// The corners of a triangle, and what it is made of.
	corner(triangle: number, index = 0) {
		return this.triangles[triangle * 3 + index] ?? 0
	}

	places(triangle: number) {
		return Tuple.make(
			this.place(this.corner(triangle)),
			this.place(this.corner(triangle, 1)),
			this.place(this.corner(triangle, 2))
		)
	}

	// Only the triangles that pass.
	filter(test: (triangle: number) => boolean) {
		const kept = Uint8Array.from({length: this.count}, (_, triangle) => (test(triangle) ? 1 : 0))
		return new Mass(
			this.corners,
			this.pieces,
			this.triangles.filter((_, index) => kept[Math.floor(index / 3)] === 1)
		)
	}
}
