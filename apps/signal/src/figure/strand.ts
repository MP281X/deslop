// Display a column of cloth or a ribbon relative to its ties, even between Verlet steps.
// Never feed a display correction back into the solver as velocity.
import {Array, Number, Option, Predicate} from 'effect'

import type {Band, Tie} from './ribbon.ts'
import type {Cut} from './sheet.ts'

import {exactHypot} from '#rules/exact.ts'
import {f32, forRange, larger, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const AXES = [0, 1, 2] as const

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
	private readonly nths: readonly number[]
	private readonly last: number
	private readonly rest: number
	private readonly from: Option.Option<Tie>
	private readonly to: Option.Option<Tie>
	private readonly start = new Vec()
	private readonly end = new Vec()

	// Every point of `src`, three numbers each, drawn in `out`, four each.
	private constructor(
		src: Float32Array,
		out: Float32Array,
		nths: readonly number[],
		ties: {readonly from?: Tie; readonly rest?: number; readonly to?: Option.Option<Tie>}
	) {
		this.src = src
		this.out = out
		this.nths = nths
		this.last = Number.decrement(src.length / 3)
		this.rest = ties.rest ?? 0
		this.from = Option.fromUndefinedOr(ties.from)
		this.to = ties.to ?? Option.none()
	}

	static sheet(src: Float32Array, out: Float32Array, cut: Cut, options: {readonly paper: boolean}) {
		// Torn paper flattens onto the floor, including its first row. It has no fixed seam.
		if (options.paper) return [new Strand(src, out, Array.range(0, Number.decrement(cut.cols * cut.rows)), {})]
		return Array.makeBy(cut.cols, column => {
			const j = column * 3
			const from = {bone: cut.bone, x: cut.rest[j] ?? 0, y: cut.rest[Number.increment(j)] ?? 0, z: cut.rest[j + 2] ?? 0}
			const nths = Array.makeBy(cut.rows, row => row * cut.cols + column)
			return new Strand(src, out, nths, {from})
		})
	}

	static ribbon(src: Float32Array, out: Float32Array, band: Band, joints: readonly (readonly number[])[]) {
		return new Strand(src, out, Array.range(0, Number.decrement(src.length / 3)), {
			from: restOf(band.from, joints),
			rest: band.length,
			to: Option.map(band.to, tie => restOf(tie, joints))
		})
	}

	copy(pieces: Float32Array, shift: Vec) {
		this.reach(this.start.set(shift), pieces, this.from, this.nths[0] ?? 0)
		// Translate the solved shape intact. Only a band tied at both ends needs a varying correction.
		this.reach(this.end.set(this.start), pieces, this.to, this.last)
		this.end.add(this.start, -1).scale(1 / this.last)
		const x: number = this.start.x
		const y: number = this.start.y
		const z: number = this.start.z
		const dx: number = this.end.x
		const dy: number = this.end.y
		const dz: number = this.end.z
		for (const i of this.nths) {
			this.out[i * 4] = f32(this.src, i * 3) + x + dx * i
			this.out[Number.increment(i * 4)] = f32(this.src, Number.increment(i * 3)) + y + dy * i
			this.out[i * 4 + 2] = f32(this.src, i * 3 + 2) + z + dz * i
		}
		if (this.rest > 0) this.trim((this.rest / this.last) * 1.04)
	}

	// From where the solver has a point to its tie as drawn.
	private reach(out: Vec, pieces: Float32Array, to: Option.Option<Tie>, nth: number) {
		const tie = Option.getOrUndefined(to)
		if (Predicate.isUndefined(tie)) return
		const row = tie.bone * 12
		out.put(
			axis(pieces, row, tie) - f32(this.src, nth * 3),
			axis(pieces, row + 4, tie) - f32(this.src, Number.increment(nth * 3)),
			axis(pieces, row + 8, tie) - f32(this.src, nth * 3 + 2)
		)
	}

	// After both ties move, even a single skipped solve can leave one huge
	// link. Carry a loose end along; never pull a tied end off its bone.
	private trim(limit: number) {
		const longest = {gap: 0}
		for (const i of this.nths) {
			const before = Number.decrement(i)
			const far = i === 0 ? 0 : this.gap(before, i)
			if (Option.isSome(this.to)) longest.gap = larger(longest.gap, far)
			else if (far > limit) for (const k of AXES) this.draw(i * 4 + k, f32(this.out, before * 4 + k), 1 - limit / far)
		}
		if (longest.gap <= limit) return
		// Blend toward the straight line just enough to bound every link by
		// the larger of its rest length and the distance the joints require.
		const chord = this.gap(0, this.last) / this.last
		const most = larger(limit, chord * 1.06)
		if (longest.gap <= most) return
		forRange(1, this.last, i => {
			for (const k of AXES) {
				const straight = lerp(f32(this.out, k), f32(this.out, this.last * 4 + k), i / this.last)
				this.draw(i * 4 + k, straight, (longest.gap - most) / (longest.gap - chord))
			}
		})
	}

	private draw(at: number, to: number, share: number) {
		this.out[at] = lerp(f32(this.out, at), to, share)
	}

	private gap(i: number, j: number) {
		const x = f32(this.out, i * 4) - f32(this.out, j * 4)
		const y = f32(this.out, Number.increment(i * 4)) - f32(this.out, Number.increment(j * 4))
		const z = f32(this.out, i * 4 + 2) - f32(this.out, j * 4 + 2)
		return exactHypot(x, y, z)
	}
}
