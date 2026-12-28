// The edges of all bodies together: there is a line where their common surface has an edge, and none where two bodies only
// touch flush, or lie inside one another.
import {Array, Function, MutableHashMap, Number, Option, Order, pipe} from 'effect'

import {Shape, listAt} from './solids.ts'
import type {HullEdge, Solid, SolidGrid} from './solids.ts'
import {apart, dot, minus, moved, part, scaled, towards} from './triple.ts'

import {atNum, larger, mostOf, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The cells around one, in the order they are looked through.
const AROUND = Array.flatMap([-1, 0, 1], z =>
	Array.flatMap([-1, 0, 1], y => Array.map([-1, 0, 1], x => x + 4096 * (y + 4096 * z)))
)

// Nothing, an edge against the air, one along another material, and one where two surfaces meet inwards.
export const EdgeKind = {Air: 1, Beside: 2, Inner: 3, None: 0} as const

export type StillEdge = {
	from: Vec3
	// Its first and last end are those of the body itself.
	isFirst: boolean
	isFlat: boolean
	isLast: boolean
	isTwin: boolean
	readonly kind: number
	readonly one: Vec3
	solid: Solid
	// Metres along its way at both ends.
	start: number
	stop: number
	to: Vec3
	readonly two: Vec3
	readonly way: Vec3
}

// A whole edge of one body, with the sides that meet there.
class HullLine {
	private readonly from: Vec3
	private readonly grid: SolidGrid
	private readonly isFlat: boolean
	private readonly one: Vec3
	private readonly solid: Solid
	private readonly to: Vec3
	private readonly two: Vec3

	constructor(grid: SolidGrid, solid: Solid, edge: HullEdge) {
		this.grid = grid
		this.solid = solid
		this.from = solid.place(edge[0])
		this.to = solid.place(edge[1])
		this.isFlat = solid.thin < 0.16
		const one = solid.turn(solid.hull.faces[edge[2]]?.normal ?? solid.upright)
		const two = solid.turn(solid.hull.faces[edge[3]]?.normal ?? solid.upright)
		// A thin thing is drawn round the side one sees: the first is its broad one.
		const isTurned = this.isFlat && Math.abs(dot(two, solid.upright)) > Math.abs(dot(one, solid.upright))
		this.one = isTurned ? two : one
		this.two = isTurned ? one : two
	}

	// A point beside it, that far out along both sides.
	private beside(share: number, one: number, two: number) {
		return moved(moved(towards(this.from, this.to, share), this.one, one), this.two, two)
	}

	private kindAt(share: number) {
		const step = smaller(0.03, this.solid.thin * 0.45 + 0.004)
		const one = this.grid.bodyAt(this.beside(share, step, -step), this.solid)
		const two = this.grid.bodyAt(this.beside(share, -step, step), this.solid)
		if (Option.isSome(one) && Option.isSome(two)) return EdgeKind.None
		const near = Option.orElse(one, () => two)
		if (Option.isNone(near)) return EdgeKind.Air
		if (Option.isSome(this.grid.bodyAt(this.beside(share, step, step), this.solid))) {
			return this.isFlat ? EdgeKind.None : EdgeKind.Inner
		}
		return Option.exists(near, other => other.material === this.solid.material) ? EdgeKind.None : EdgeKind.Beside
	}

	// Two plates of one cloth have no line where they are sewn.
	private isSewn(share: number) {
		return (
			this.solid.thin < 0.07 &&
			Array.some([0.004, 0.012], off =>
				Option.exists(
					this.grid.sheetAt(this.beside(share, -this.solid.thin / 2, off), this.solid),
					other => other.material === this.solid.material
				)
			)
		)
	}

	pieces() {
		const long = apart(this.from, this.to)
		if (long < 0.1 || (this.isFlat && long <= this.solid.thin * 1.05)) return []
		const steps = larger(1, smaller(60, Number.round(long / 0.3, 0)))
		const kinds = Array.makeBy(steps, step => {
			const share = (step + 0.5) / steps
			return this.isSewn(share) ? EdgeKind.None : this.kindAt(share)
		})
		const starts = pipe(
			Number.increment(steps),
			Array.makeBy(Function.identity),
			Array.filter(step => kinds[step] !== kinds[Number.decrement(step)])
		)
		const edge = {
			isFlat: this.isFlat,
			isTwin: false,
			one: this.one,
			solid: this.solid,
			start: 0,
			stop: 0,
			two: this.two,
			way: scaled(minus(this.to, this.from), 1 / long)
		}
		return Array.getSomes(
			Array.zipWith(starts, Array.drop(starts, 1), (first, last) =>
				kinds[first] === EdgeKind.None
					? Option.none()
					: Option.some({
							...edge,
							from: part(this.from, this.to, first, steps),
							isFirst: first === 0,
							isLast: last === steps,
							kind: atNum(kinds, first),
							to: part(this.from, this.to, last, steps)
						} satisfies StillEdge)
			)
		)
	}
}

// The brush draws the rows of tiles and the joints of the paving; what is smallest, and what is laid thin on the ground,
// has no line either.
function isLeft(grid: SolidGrid, solid: Solid) {
	const big = mostOf(solid.sizes)
	if (
		(solid.material === 24 && solid.thin < 0.1) ||
		solid.material === 7 ||
		solid.material === 8 ||
		Number.sumAll(solid.sizes) - big - solid.thin < 0.035 ||
		big < 0.12
	) {
		return true
	}
	return (
		solid.thin < 0.06 &&
		Math.abs(solid.upright[1]) > 0.75 &&
		Option.isSome(grid.bodyAt([solid.at[0], solid.at[1] - solid.thin / 2 - 0.03, solid.at[2]], solid))
	)
}

export function edgesOf(grid: SolidGrid, solid: Solid) {
	return solid.mesh === Shape.Drum || isLeft(grid, solid)
		? []
		: Array.flatMap(solid.hull.edges, edge => new HullLine(grid, solid, edge).pieces())
}

// An edge runs one way only, so that the same one is known again.
function straight(edge: StillEdge) {
	const [x, y, z] = edge.way
	const isBack = x < -0.01 || (Math.abs(x) <= 0.01 && (y < -0.01 || (Math.abs(y) <= 0.01 && z < 0)))
	const way = isBack ? scaled(edge.way, -1) : edge.way
	const from = isBack ? edge.to : edge.from
	const to = isBack ? edge.from : edge.to
	return {
		...edge,
		from,
		isFirst: isBack ? edge.isLast : edge.isFirst,
		isLast: isBack ? edge.isFirst : edge.isLast,
		start: dot(from, way),
		stop: dot(to, way),
		to,
		way
	} satisfies StillEdge
}

// One line for both: as long as the two together.
function join(twin: StillEdge, edge: StillEdge) {
	const joined: StillEdge = twin
	// Both sides of a sheet share one stroke: it is seen from either.
	if (edge.isFlat && joined.isFlat && dot(edge.one, joined.one) < -0.5) joined.isTwin = true
	if (edge.start < joined.start - 0.02) {
		joined.start = edge.start
		joined.from = edge.from
		joined.isFirst = edge.isFirst
	}
	if (edge.stop > joined.stop + 0.02) {
		joined.stop = edge.stop
		joined.to = edge.to
		joined.isLast = edge.isLast
	}
	if (!edge.isFlat && joined.isFlat) {
		joined.isFlat = false
		joined.solid = edge.solid
	}
}

// The edges that are drawn: one that several bodies share once, as long as all of it.
export class SharedEdges {
	readonly kept: StillEdge[] = Array.empty()
	private readonly known = MutableHashMap.empty<number, {readonly edge: StillEdge; readonly foot: Vec3}[]>()

	constructor(found: readonly StillEdge[]) {
		const byLength = Order.flip(
			Order.mapInput(Order.Number, (edge: StillEdge) => Math.hypot(...minus(edge.to, edge.from)))
		)
		for (const edge of Array.sort(found, byLength)) this.add(straight(edge))
	}

	private twin(edge: StillEdge, foot: Vec3, key: number) {
		return Array.findFirst(AROUND, step =>
			pipe(
				this.known,
				MutableHashMap.get(key + step),
				Option.flatMap(
					Array.findFirst(
						one =>
							apart(one.foot, foot) < 0.05 &&
							dot(one.edge.way, edge.way) > 0.9995 &&
							edge.start < one.edge.stop + 0.06 &&
							edge.stop > one.edge.start - 0.06
					)
				)
			)
		)
	}

	private add(edge: StillEdge) {
		// The point of its whole line that is nearest to the middle of the stretch.
		const foot = moved(edge.from, edge.way, -edge.start)
		const key =
			4096 ** 3 * Array.reduceRight(edge.way, 0, (sum, value) => sum * 25 + Number.round(value * 12, 0) + 12) +
			Array.reduceRight(foot, 0, (sum, value) => sum * 4096 + Number.round(value / 0.25, 0) + 2048)
		Option.match(this.twin(edge, foot, key), {
			onNone: () => {
				listAt(this.known, key, {edge, foot})
				this.kept[this.kept.length] = edge
			},
			onSome: one => {
				join(one.edge, edge)
			}
		})
	}
}
