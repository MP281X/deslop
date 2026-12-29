// Display a column of cloth or a ribbon relative to its ties, even between Verlet steps.
// Never feed a display correction back into the solver as velocity.
import {Array, Number, Option, Predicate} from 'effect'

import type {Band, Tie} from './ribbon.ts'
import type {Cut} from './sheet.ts'

import {f32} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Ribbon ties are joint-relative. Piece matrices take coordinates in the rest model.
function restOf(tie: Tie, joints: readonly (readonly number[])[]) {
	const joint = joints[tie.bone]
	return {bone: tie.bone, x: tie.x + (joint?.[0] ?? 0), y: tie.y + (joint?.[1] ?? 0), z: tie.z + (joint?.[2] ?? 0)}
}

function axis(m: Float32Array, j: number, tie: Tie) {
	return f32(m, j) * tie.x + f32(m, Number.increment(j)) * tie.y + f32(m, j + 2) * tie.z + f32(m, j + 3)
}

export class Strand {
	private readonly src: Float32Array
	private readonly out: Float32Array
	private readonly start: number
	private readonly stride: number
	private readonly from: Option.Option<Tie>
	private readonly to: Option.Option<Tie>
	private readonly delta = new Vec()

	private constructor(
		src: Float32Array,
		out: Float32Array,
		start: number,
		stride: number,
		from = Option.none<Tie>(),
		to = Option.none<Tie>()
	) {
		this.src = src
		this.out = out
		this.start = start
		this.stride = stride
		this.from = from
		this.to = to
	}

	static sheet(src: Float32Array, out: Float32Array, cut: Cut, options: {readonly paper: boolean}) {
		// Torn paper flattens onto the floor, including its first row. It has no fixed seam.
		if (options.paper) return [new Strand(src, out, 0, 3)]
		return Array.makeBy(cut.cols, column => {
			const j = column * 3
			const tie = {bone: cut.bone, x: cut.rest[j] ?? 0, y: cut.rest[Number.increment(j)] ?? 0, z: cut.rest[j + 2] ?? 0}
			return new Strand(src, out, j, cut.cols * 3, Option.some(tie))
		})
	}

	static ribbon(src: Float32Array, out: Float32Array, band: Band, joints: readonly (readonly number[])[]) {
		const end = Option.map(band.to, tie => restOf(tie, joints))
		return new Strand(src, out, 0, 3, Option.some(restOf(band.from, joints)), end)
	}

	private offset(pieces: Float32Array, tie: Tie, j: number) {
		const row = tie.bone * 12
		return this.delta.put(
			axis(pieces, row, tie) - f32(this.src, j),
			axis(pieces, row + 4, tie) - f32(this.src, Number.increment(j)),
			axis(pieces, row + 8, tie) - f32(this.src, j + 2)
		)
	}

	copy(pieces: Float32Array, shift: {readonly x: number; readonly y: number; readonly z: number}) {
		const from = Option.getOrUndefined(this.from)
		const start = Predicate.isUndefined(from) ? shift : this.offset(pieces, from, this.start)
		const x: number = start.x
		const y: number = start.y
		const z: number = start.z
		// Translate the solved shape intact. Only a band tied at both ends needs a varying correction.
		const last = this.src.length - 3
		const to = Option.getOrUndefined(this.to)
		const end = Predicate.isUndefined(to) ? start : this.offset(pieces, to, last)
		const dx = (end.x - x) / last
		const dy = (end.y - y) / last
		const dz = (end.z - z) / last
		const loop = {j: this.start}
		while (loop.j < this.src.length) {
			const j: number = loop.j
			this.out[j] = f32(this.src, j) + x + dx * j
			this.out[Number.increment(j)] = f32(this.src, Number.increment(j)) + y + dy * j
			this.out[j + 2] = f32(this.src, j + 2) + z + dz * j
			loop.j += this.stride
		}
	}
}
