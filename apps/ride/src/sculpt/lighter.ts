// How a shape gets lighter when it is far away. No corner moves: at every step some are folded into a neighbour, and the triangles between the two are gone.
// A corner may fold as long as each one that ever stood there stays near the new skin and lit as before. How near is what a step says, in the shape's own units: the worst an eye could see.
import type {Buffer} from 'node:buffer'

import {Array, Function, MutableHashSet, Number, Option, Result, pipe} from 'effect'

import {add, clamp, cross, dot, length, scale, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// Where a corner's sixteen bytes say at which step it folds, 0 for never, and into which other one, so many further on. The rest is written by packCorners in clay.ts.
const SIZE = 16
const STEP = 13
// Where the skin is flat, a turn of the light counts as moving its border by at most this far.
const FLAT = 0.2
// So far apart two bones may carry a corner.
const BEND = 0.14
// Around what bends there is a line, up to five dots out along the light: an eighth of a turn moves it by half a dot, from wherever one sees it.
const RIM = 0.05
// Two colours run into each other between their corners: when one of them stands further off, the middle between the two moves by half of that.
const BLEND = 0.5
// The corners of a stroke's three lanes, side by side: near left, near right, far left and far right of each.
const LANES = [0, 1, 2, 4, 6, 7, 8, 10, 12, 13, 14, 16]
// Where two lanes lie side by side, by their places in that list.
const GAPS = [
	[1, 4],
	[3, 6],
	[5, 8],
	[7, 10]
] as const
// Which of them folds into which, for one lane as wide as all three.
const LANE = [
	[1, 9],
	[3, 11],
	[4, 5],
	[6, 7],
	[8, 9],
	[10, 11]
] as const
// How far off each step may be.
export const STEPS = [0.0005, 0.001, 0.002, 0.004, 0.008, 0.016, 0.032, 0.064]

// `colour`: which clay, and `kind`: which clay and which bones, only the same folds together. `pull`: how much the first bone pulls.
type Corner = {
	readonly colour: number
	readonly kind: number
	readonly n: Vector
	readonly p: Vector
	readonly pull: number
}
type Triple = readonly [number, number, number]
type Face = {corners: Triple; lost: readonly number[]}

function moving(triple: Triple, from: number, to: number) {
	const [a, b, c] = triple
	return [a === from ? to : a, b === from ? to : b, c === from ? to : c] satisfies Triple
}

// The place on a triangle that is nearest to `w`, as the share of each of its corners; `u` and `v` are its sides and all three begin at the first.
function nearest(u: Vector, v: Vector, w: Vector) {
	const uu = dot(u, u)
	const uv = dot(u, v)
	const vv = dot(v, v)
	const wu = dot(w, u)
	const wv = dot(w, v)
	const area = Number.max(uu * vv - uv * uv, 1e-18)
	const g = (vv * wu - uv * wv) / area
	const h = (uu * wv - uv * wu) / area
	if (g >= 0 && h >= 0 && g + h <= 1) return [1 - g - h, g, h] satisfies Triple
	const onU = clamp(wu / Number.max(uu, 1e-18), 0, 1)
	const onV = clamp(wv / Number.max(vv, 1e-18), 0, 1)
	const across = clamp((wv - wu + uu - uv) / Number.max(uu + vv - 2 * uv, 1e-18), 0, 1)
	const toU = length(...sub(w, scale(u, onU)))
	const toV = length(...sub(w, scale(v, onV)))
	const toAcross = length(...sub(w, add(scale(u, 1 - across), v, across)))
	if (toU <= toV && toU <= toAcross) return [1 - onU, onU, 0] satisfies Triple
	return (toV <= toAcross ? [1 - onV, 0, onV] : [0, 1 - across, across]) satisfies Triple
}

class Folding {
	private readonly corners: readonly Corner[]
	private readonly rim: number
	// The faces around each corner, those that are left.
	private readonly around: (readonly Face[])[]
	// How sharply the skin bends there, and whether it is an open edge, which stays as it is.
	private readonly bends: readonly number[]
	private readonly open: readonly boolean[]
	// Whether the triangles turn the way their corners are lit, or the other way round.
	private readonly winding: number

	constructor(corners: readonly Corner[], triangles: readonly Triple[], rim: number) {
		this.corners = corners
		this.rim = rim
		this.around = Array.map(corners, () => [])
		for (const triple of triangles) {
			const face: Face = {corners: triple, lost: []}
			for (const corner of triple) this.around[corner] = [...this.faces(corner), face]
		}
		this.bends = Array.map(corners, (corner, n) =>
			Array.reduce(this.neighbours(n), 0, (most, other) => {
				const next = this.corner(other)
				return Number.max(most, length(...sub(corner.n, next.n)) / Number.max(length(...sub(corner.p, next.p)), 1e-9))
			})
		)
		this.open = Array.map(corners, (_, n) => Array.some(this.neighbours(n), other => this.between(n, other) !== 2))
		this.winding = Math.sign(
			Number.sumAll(Array.map(triangles, triple => Math.sign(dot(this.facing(triple), this.corner(triple[0]).n))))
		)
	}

	private corner(n: number) {
		return this.corners[n] ?? {colour: -1, kind: -1, n: [0, 0, 0], p: [0, 0, 0], pull: 0}
	}

	private faces(n: number) {
		return this.around[n] ?? []
	}

	private neighbours(n: number) {
		return pipe(
			this.faces(n),
			Array.flatMap(face => face.corners),
			Array.filter(corner => corner !== n),
			Array.dedupe
		)
	}

	private between(a: number, b: number) {
		return Array.countBy(this.faces(a), face => Array.contains(face.corners, b))
	}

	private facing(triple: Triple) {
		const [a, b, c] = triple
		const from = this.corner(a).p
		return cross(sub(this.corner(b).p, from), sub(this.corner(c).p, from))
	}

	// How far a corner lies from a triangle.
	private gap(n: number, triple: Triple) {
		const from = this.corner(triple[0]).p
		const u = sub(this.corner(triple[1]).p, from)
		const v = sub(this.corner(triple[2]).p, from)
		const w = sub(this.corner(n).p, from)
		const [, g, h] = nearest(u, v, w)
		return length(...sub(w, add(scale(u, g), v, h)))
	}

	// The one of them a corner lies on: what one sees there from now on.
	private under<A>(n: number, all: readonly A[], triple: (one: A) => Triple) {
		return pipe(
			all,
			Array.map(one => ({gap: this.gap(n, triple(one)), one})),
			Array.reduce(Option.none<{readonly gap: number; readonly one: A}>(), (best, next) =>
				Option.exists(best, known => known.gap <= next.gap) ? best : Option.some(next)
			),
			Option.map(best => best.one)
		)
	}

	// That, or how far wrong the light, the bones and the colour there would seem.
	private away(n: number, triple: Triple) {
		const corner = this.corner(n)
		const a = this.corner(triple[0])
		const b = this.corner(triple[1])
		const c = this.corner(triple[2])
		const u = sub(b.p, a.p)
		const v = sub(c.p, a.p)
		const w = sub(corner.p, a.p)
		const [f, g, h] = nearest(u, v, w)
		const lit = add(add(scale(a.n, f), b.n, g), c.n, h)
		const foreign =
			(a.colour === corner.colour ? 0 : f) + (b.colour === corner.colour ? 0 : g) + (c.colour === corner.colour ? 0 : h)
		const turned = length(...sub(scale(lit, 1 / Number.max(length(...lit), 1e-9)), corner.n))
		return pipe(
			length(...sub(w, add(scale(u, g), v, h))),
			Number.max(foreign * BLEND * pipe(length(...u), Number.max(length(...v)), Number.max(length(...sub(c.p, b.p))))),
			Number.max(Math.abs(a.pull * f + b.pull * g + c.pull * h - corner.pull) * BEND),
			Number.max(turned * Number.min(FLAT, 1 / Number.max(this.bends[n] ?? 0, 1e-9))),
			Number.max(turned > 0.12 ? turned * this.rim : 0)
		)
	}

	// Whether a face that lost a corner to another still looks the way its corners are lit, and nearly the way it did.
	private holds(face: Face, moved: Triple) {
		const before = this.facing(face.corners)
		const after = this.facing(moved)
		const size = length(...after)
		if (size < 1e-14 || dot(before, after) < 0.35 * length(...before) * size) return false
		return Array.every(moved, corner => dot(after, this.corner(corner).n) * this.winding > 0.3 * size)
	}

	// Whether folding `from` into `to` keeps everything that ever stood there within `most`.
	private fits(from: number, to: number, most: number) {
		const a = this.corner(from)
		const b = this.corner(to)
		if (a.kind !== b.kind || Math.abs(a.pull - b.pull) > 0.24) return false
		if (Array.intersection(this.neighbours(from), this.neighbours(to)).length !== 2) return false
		const kept = Array.filter(this.faces(from), face => !Array.contains(face.corners, to))
		if (!Array.every(kept, face => this.holds(face, moving(face.corners, from, to)))) return false
		const moved = Array.map(kept, face => moving(face.corners, from, to))
		return Array.every([from, ...Array.flatMap(this.faces(from), face => face.lost)], n =>
			Option.exists(this.under(n, moved, Function.identity), triple => this.away(n, triple) <= most)
		)
	}

	private fold(from: number, to: number) {
		const [gone, kept] = Array.partition(this.faces(from), face =>
			Array.contains(face.corners, to) ? Result.succeed(face) : Result.fail(face)
		)
		const lost = [from, ...Array.flatMap(this.faces(from), face => face.lost)]
		for (const face of gone) {
			for (const corner of face.corners) this.around[corner] = Array.filter(this.faces(corner), other => other !== face)
		}
		for (const face of kept) {
			face.corners = moving(face.corners, from, to)
			face.lost = []
		}
		this.around[to] = [...this.faces(to), ...kept]
		this.around[from] = []
		// Each belongs to the face it lies on now.
		for (const corner of lost) {
			Option.map(
				this.under(corner, kept, face => face.corners),
				face => {
					const under: Face = face
					under.lost = [...under.lost, corner]
				}
			)
		}
	}

	// Folds what may be folded at this step, over and over until nothing more fits. `write` hears which corner went into which.
	step(most: number, write: (from: number, to: number) => void) {
		const waiting = MutableHashSet.fromIterable(Array.makeBy(this.corners.length, Function.identity))
		for (const from of waiting) {
			MutableHashSet.remove(waiting, from)
			if (this.open[from] === false) {
				const around = this.neighbours(from)
				pipe(
					around,
					Array.findFirst(to => this.fits(from, to, most)),
					Option.map(to => {
						this.fold(from, to)
						write(from, to)
						for (const corner of around) MutableHashSet.add(waiting, corner)
					})
				)
			}
		}
	}
}

// Every corner's bytes, and what is told of them.
class Packed {
	private readonly bytes: Buffer
	private readonly k: number
	readonly count: number

	constructor(bytes: Buffer, k: number) {
		this.bytes = bytes
		this.count = bytes.length / SIZE
		this.k = k
	}

	read(n: number) {
		const o = n * SIZE
		const colour = this.bytes.readUInt8(o + 11)
		return {
			colour,
			kind: this.bytes.readUInt16LE(o + 6) * 256 + colour,
			n: [this.bytes.readInt8(o + 8) / 127, this.bytes.readInt8(o + 9) / 127, this.bytes.readInt8(o + 10) / 127],
			p: [
				this.bytes.readInt16LE(o) * this.k,
				this.bytes.readInt16LE(o + 2) * this.k,
				this.bytes.readInt16LE(o + 4) * this.k
			],
			pull: this.bytes.readUInt8(o + 12) / 255
		} satisfies Corner
	}

	fold(step: number, from: number, to: number) {
		this.bytes.writeUInt8(step, from * SIZE + STEP)
		this.bytes.writeUInt16LE((to - from + 65_536) % 65_536, Number.increment(from * SIZE + STEP))
	}
}

// Writes into which corner each one folds and at which step. The first `skin` corners of triangles are the skin, the rest lies on it.
export function lighten(bytes: Buffer, triangles: readonly number[], skin: number, k: number) {
	const packed = new Packed(bytes, k)
	const corners = Array.makeBy(packed.count, n => packed.read(n))
	const faces = pipe(
		triangles,
		Array.take(skin),
		Array.chunksOf(3),
		Array.map(corner => [corner[0], corner[1] ?? 0, corner[2] ?? 0] satisfies Triple)
	)
	const folding = new Folding(corners, faces, Array.some(corners, corner => corner.pull < 1) ? RIM : 0)
	Array.forEach(STEPS, (most, n) => {
		folding.step(most, (from, to) => {
			packed.fold(Number.increment(n), from, to)
		})
	})
	// Each lane of a stroke is a little longer or shorter than the one beside it. Where half of that is less than a step, one lane as wide as all three is the same stroke.
	const strokes = pipe(
		triangles,
		Array.drop(skin),
		Array.chunksOf(18),
		Array.map(stroke => Array.map(LANES, n => stroke[n] ?? 0)),
		Array.filter(stroke => Array.dedupe(stroke).length === LANES.length)
	)
	const gaps = Array.flatMap(strokes, stroke =>
		Array.map(GAPS, gap =>
			length(...sub(corners[stroke[gap[0]] ?? 0]?.p ?? [0, 0, 0], corners[stroke[gap[1]] ?? 0]?.p ?? [0, 0, 0]))
		)
	)
	const ragged = Number.sumAll(gaps) / Number.max(gaps.length, 1) / 2
	const step = Number.increment(Array.countBy(STEPS, most => most < ragged))
	for (const stroke of strokes) {
		for (const lane of LANE) packed.fold(step, stroke[lane[0]] ?? 0, stroke[lane[1]] ?? 0)
	}
}
