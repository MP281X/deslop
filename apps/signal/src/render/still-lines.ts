// The hand's own line on everything that stands still, and what gathers at its foot: a wash up the wall and out over the
// ground, grass in the joints and leaves that drifted together. A long edge becomes strokes of about two metres.
import {Array, Function, Number, Option, Predicate, Tuple, pipe} from 'effect'

import {threeOf, throwOf} from './dice.ts'
import {Cell, onJoint} from './mosaic.ts'
import type {Stone} from './mosaic.ts'
import type {BlockModel} from './pack.ts'
import {Shape, SolidGrid, solidsOf} from './solids.ts'
import type {Face, Solid} from './solids.ts'
import {EdgeKind, SharedEdges, edgesOf} from './still-edges.ts'
import type {StillEdge} from './still-edges.ts'
import {Mark, packStill} from './stroke-rows.ts'
import type {StillRows} from './stroke-rows.ts'
import {apart, dot, moved, towards} from './triple.ts'
import {WallFeet} from './wall-feet.ts'
import type {Foot} from './wall-feet.ts'

import {f32, larger, leastOf, mostOf, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const UP: Vec3 = [0, 1, 0]
// Paving and earth.
const OPEN_GROUND: readonly number[] = [2, 23, 38]
// Metres between two places where something may grow.
const PATCH = 1.5

// `drawn` tells of every piece whether its edges are among the lines.
export type StillInk = {
	readonly bed: StillRows
	readonly drawn: Uint8Array<ArrayBuffer>
	readonly lines: StillRows
	readonly stones: StillRows
	readonly tufts: StillRows
	readonly wash: StillRows
}

type Stroke = {
	readonly body: number
	readonly from: Vec3
	readonly marks: number
	readonly one: Vec3
	readonly reach: number
	readonly room: number
	readonly seed: number
	readonly to: Vec3
	readonly two: Vec3
	readonly weight: number
}

function endsOf(ends: {readonly isFirst: boolean; readonly isLast: boolean}) {
	return (ends.isFirst ? Mark.IsFirst : 0) + (ends.isLast ? Mark.IsLast : 0)
}

function packStrokes(strokes: readonly Stroke[], margin: (stroke: Stroke) => number) {
	return packStill(
		Array.map(strokes, stroke => ({
			ball: [...towards(stroke.from, stroke.to, 0.5), apart(stroke.from, stroke.to) / 2 + margin(stroke)],
			body: stroke.body,
			from: stroke.from,
			reach: stroke.reach,
			seven: stroke.seed,
			small: [...stroke.one, 0, ...stroke.two, 0],
			tail: [stroke.room, stroke.reach, stroke.marks, stroke.weight],
			to: stroke.to,
			touches: [stroke.from, stroke.to]
		}))
	)
}

// Those with as many corners lie together, and are drawn together.
function packStones(stones: readonly Stone[]) {
	return packStill(
		pipe(
			stones,
			Array.sortWith(stone => stone.corners.length, Number.Order),
			Array.map(stone => ({
				ball: [...stone.at, 0.64],
				body: stone.nth,
				from: stone.at,
				reach: 60,
				seven: stone.corners.length,
				small: Array.map(Array.flatten(stone.corners), value => value / 1.5),
				tail: [60],
				to: [stone.tone, stone.seed, stone.kind],
				touches: [stone.at]
			}))
		),
		5
	)
}

export class StillHand {
	private readonly grid = new SolidGrid()
	private readonly lines = Array.empty<Stroke>()
	private readonly rows: Float32Array
	private readonly solids: readonly Solid[]
	private thrown = 1
	private readonly tufts = Array.empty<Stroke>()
	private readonly wash = Array.empty<Stroke>()

	constructor(rows: Float32Array, chunks: ArrayBuffer, models: readonly BlockModel[]) {
		this.rows = rows
		// What moves is drawn as it stands; water and the glass of lamps have no line.
		this.solids = Array.filter(solidsOf(rows, chunks, models), solid => {
			const motion = f32(rows, solid.nth * 20 + 7)
			return (
				(motion <= 0 || (motion >= 7 && motion < 10)) && solid.isWhole && solid.material !== 7 && solid.material !== 15
			)
		})
		for (const solid of this.solids) this.grid.add(solid)
	}

	private seed() {
		this.thrown = Number.increment(this.thrown)
		return throwOf(this.thrown)
	}

	// How much of its body a line has on its narrow side.
	private roomOf(edge: StillEdge, long: number) {
		if (edge.isFlat) return Number.sumAll(edge.solid.sizes) - mostOf(edge.solid.sizes) - edge.solid.thin
		const rise = Math.abs(edge.way[1])
		return (edge.solid.reach[1] * 2 - 0.08 < 0.4 && rise < 0.3) || (long > 1.2 && rise < 0.2 && this.isStanding(edge))
			? smaller(0.2, edge.solid.thin)
			: edge.solid.thin
	}

	// Whether something lies close below its upright side.
	private isStanding(edge: StillEdge) {
		const [x, y, z] = moved(
			towards(edge.from, edge.to, 0.5),
			Math.abs(edge.one[1]) < Math.abs(edge.two[1]) ? edge.one : edge.two,
			0.07
		)
		return Option.isSome(this.grid.bodyAt([x, y - 0.24, z], edge.solid))
	}

	// Two strokes do not meet exactly.
	private slip(nth: number, count: number) {
		return nth === 0 || nth === count ? 0 : (throwOf(this.thrown * 31 + nth) - 0.5) * 0.2
	}

	private look(edge: StillEdge, long: number) {
		const room = this.roomOf(edge, long)
		const strength = {[EdgeKind.Air]: 1, [EdgeKind.Beside]: 0.45, [EdgeKind.Inner]: 0.8}[edge.kind] ?? 1
		return {
			marks:
				(edge.kind === EdgeKind.Inner ? Mark.Foot : 0) + (edge.isFlat ? Mark.Flat : 0) + (edge.isTwin ? Mark.Twin : 0),
			reach: smaller(150, 5 + room * 42 + long * 5) * (edge.kind === EdgeKind.Beside ? 0.5 : 1),
			room,
			weight: strength * (0.55 + 0.45 * smaller(1, room / 0.5)) * (0.8 + 0.2 * smaller(1, long / 2))
		}
	}

	private edge(edge: StillEdge) {
		const long = apart(edge.from, edge.to)
		if (long < 0.09 || (edge.kind === EdgeKind.Inner && Math.abs(edge.way[1]) < 0.35)) return
		const look = this.look(edge, long)
		const count = larger(1, Number.round(long / (1.7 + 1.1 * throwOf(this.thrown * 7)), 0))
		for (const nth of Array.makeBy(count, Function.identity)) {
			const next = Number.increment(nth)
			const stroke: Stroke = {
				...look,
				body: edge.solid.nth,
				from: towards(edge.from, edge.to, (nth + this.slip(nth, count)) / count),
				marks: look.marks + endsOf({isFirst: nth === 0 && edge.isFirst, isLast: next === count && edge.isLast}),
				one: edge.one,
				seed: throwOf(Number.increment(this.thrown)),
				to: towards(edge.from, edge.to, (next + this.slip(next, count)) / count),
				two: edge.two
			}
			this.thrown = Number.increment(this.thrown)
			this.lines[this.lines.length] = stroke
			if (long / count > 0.5 && look.room > 0.2) this.again(stroke)
		}
	}

	// Now and then the hand goes over it again.
	private again(stroke: Stroke) {
		if (throwOf(this.thrown * 13) >= 0.22) return
		this.thrown = Number.increment(this.thrown)
		const share = throwOf(this.thrown * 3) * 0.35
		this.lines[this.lines.length] = {
			...stroke,
			from: towards(stroke.from, stroke.to, share),
			marks: stroke.marks + Mark.Again,
			seed: throwOf(this.thrown),
			to: towards(stroke.from, stroke.to, share + 0.45),
			weight: stroke.weight * 0.55
		}
	}

	private foot(foot: Foot) {
		const big = smaller(1, foot.high / 1.6)
		const stroke = {body: foot.nth, from: foot.from, marks: endsOf(foot), one: foot.out, to: foot.to, two: UP}
		const reach = smaller(90, 14 + 60 * big)
		this.wash[this.wash.length] = {
			...stroke,
			reach,
			room: 0.22 + 0.5 * big,
			seed: this.seed(),
			weight: 0.55 + 0.45 * big
		}
		if (foot.isSoil && foot.high > 0.5) {
			this.tufts[this.tufts.length] = {...stroke, marks: 0, reach: 110, room: 0.5, seed: this.seed(), weight: 1}
		}
		if (foot.high > 0.35) {
			this.wash[this.wash.length] = {
				...stroke,
				one: UP,
				reach,
				room: smaller(foot.high * 0.6, 0.25 + 0.55 * big),
				seed: this.seed(),
				two: foot.out,
				weight: 0.5 + 0.4 * big
			}
		}
		this.lines[this.lines.length] = {
			...stroke,
			marks: stroke.marks + Mark.Foot,
			reach: smaller(60, 8 + foot.high * 20),
			room: smaller(foot.high, 0.6),
			seed: this.seed(),
			two: foot.out,
			weight: 0.75 * (0.55 + 0.45 * big)
		}
	}

	private grow(solid: Solid, face: Face) {
		const normal = solid.turn(face.normal)
		const corners = Array.map(face.corners, corner => solid.place(corner))
		const [base] = corners
		if (normal[1] < 0.985 || Predicate.isUndefined(base)) return
		const xs = Array.map(corners, corner => corner[0])
		const zs = Array.map(corners, corner => corner[2])
		// A point of it with nothing on it.
		const free = Option.liftPredicate(
			(point: Vec3) =>
				solid.holds([point[0], point[1] - 0.01, point[2]]) &&
				Option.isNone(this.grid.bodyAt([point[0], point[1] + 0.06, point[2]], solid)) &&
				Option.isNone(this.grid.bodyAt([point[0], point[1] + 0.5, point[2]], solid))
		)
		const level = dot(normal, base)
		function put(x: number, z: number) {
			return Tuple.make(x, (level - normal[0] * x - normal[2] * z) / normal[1], z)
		}
		for (const i of Array.range(Math.floor(leastOf(xs) / PATCH), Math.floor(mostOf(xs) / PATCH))) {
			for (const k of Array.range(Math.floor(leastOf(zs) / PATCH), Math.floor(mostOf(zs) / PATCH))) {
				const [right, front, what] = threeOf(i + 4001, k + 7001)
				const x = (i + right) * PATCH
				const z = (k + front) * PATCH
				const chances = threeOf(i + 311, k + 97)
				if (what < 0.3) {
					const joint = onJoint(x, z, this.turnOf(solid))
					Option.map(free(put(...joint.at)), from => {
						this.sprout(solid.nth, from, joint.way, chances[0])
					})
				} else if (what > 0.955) {
					Option.map(free(put(x, z)), from => {
						this.drift(solid.nth, from, chances)
					})
				}
			}
		}
	}

	// Which way its paving runs.
	private turnOf(solid: Solid) {
		const rule = f32(this.rows, solid.nth * 20 + 15)
		return rule === 2 || Math.abs(rule) === 4 ? f32(this.rows, solid.nth * 20 + 11) : 0
	}

	private sprout(body: number, from: Vec3, way: readonly [number, number], chance: number) {
		const long = 0.12 + 0.3 * chance
		this.tufts[this.tufts.length] = {
			body,
			from,
			marks: Mark.Sprout,
			one: [-way[1], 0, way[0]],
			reach: 80,
			room: 0.4,
			seed: this.seed(),
			to: [from[0] + way[0] * long, from[1], from[2] + way[1] * long],
			two: UP,
			weight: 1
		}
	}

	private drift(body: number, from: Vec3, chances: readonly [number, number, number]) {
		const wide = 0.7 + 1.1 * chances[1]
		const turn = chances[2] * 6.28
		this.tufts[this.tufts.length] = {
			body,
			from,
			marks: Mark.Drift,
			one: [-Math.sin(turn), 0, Math.cos(turn)],
			reach: 60,
			room: wide,
			seed: this.seed(),
			to: [from[0] + Math.cos(turn) * wide, from[1], from[2] + Math.sin(turn) * wide],
			two: UP,
			weight: 1
		}
	}

	draw(stones: readonly Stone[]) {
		const edges = Array.flatMap(this.solids, solid => edgesOf(this.grid, solid))
		for (const edge of new SharedEdges(edges).kept) this.edge(edge)
		for (const foot of Array.flatMap(this.solids, solid => new WallFeet(this.grid, solid).all())) this.foot(foot)
		for (const solid of this.solids) {
			if (Array.contains(OPEN_GROUND, solid.material)) {
				for (const face of solid.hull.faces) this.grow(solid, face)
			}
		}
		const drawn = new Uint8Array(this.rows.length / 20)
		for (const solid of this.solids) drawn[solid.nth] = solid.mesh === Shape.Drum ? 0 : 1
		return {
			bed: packStones(Array.filter(stones, stone => stone.kind > Cell.Dark)),
			drawn,
			lines: packStrokes(this.lines, Function.constant(0.28)),
			stones: packStones(Array.filter(stones, stone => stone.kind <= Cell.Dark)),
			tufts: packStrokes(this.tufts, Function.constant(1.2)),
			wash: packStrokes(this.wash, stroke => 2 * stroke.room)
		} satisfies StillInk
	}
}
