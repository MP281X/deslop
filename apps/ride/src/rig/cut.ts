// Cut planes, written anew in every picture, and the pen's strokes along their folds.
import {Array, Number, Option, Predicate} from 'effect'

import {cross, forRange, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {WHITE, onSheet} from '#shape/carve.ts'
import {Strokes, Vertices} from '#shape/pile.ts'
import type {Hang, Uv} from '#shape/pile.ts'

const NONE: Vec3 = [0, 0, 0]

export type Spot = (row: number, column: number) => readonly [number, number]

function paint(at: Spot, i: number, j: number) {
	const p = at(i, j)
	return onSheet(p[0], p[1])
}

// How strongly a fold is drawn; below 0 only where it is the outline.
export type SheetOptions = {
	readonly back?: {readonly tint: (row: number, column: number) => Vec3; readonly uv: Spot}
	readonly fold?: (row: number, column: number) => number
	readonly foot?: boolean
	readonly head?: boolean
	readonly rim?: number
	// How strongly the pen follows the rows.
	readonly row?: number
	readonly tint?: Vec3
	readonly uv: Spot
	readonly wrap?: boolean
}

export class Cut {
	readonly faces = new Vertices(2048)
	readonly strokes = new Strokes(512)
	private readonly hang: Hang

	// The bone that carries it: one that stays where the world is.
	constructor(bone: number) {
		this.hang = [0, 0, 0, -Number.increment(bone)]
	}

	begin() {
		this.faces.clear()
		this.strokes.clear()
	}

	private quad(points: readonly [Vec3, Vec3, Vec3, Vec3], uv: readonly [Uv, Uv, Uv, Uv], tint: Vec3) {
		const n = unit(cross(sub(points[2], points[0]), sub(points[3], points[1])))
		for (const i of [0, 1, 2, 0, 2, 3] as const) {
			this.faces.put({edge: 0, hang: this.hang, n, p: points[i], sd: 0.35, tint, uv: uv[i]})
		}
		return n
	}

	private line(a: Vec3, b: Vec3, n1: Vec3, n2: Option.Option<Vec3>, weight: number) {
		this.strokes.put(
			a,
			b,
			n1,
			Option.getOrElse(n2, () => mul(n1, -1)),
			(this.strokes.n * 7.31) % 40,
			weight,
			this.hang
		)
	}

	// Rows of points, going down or along; columns turn left.
	sheet(rows: readonly (readonly Vec3[])[], look: SheetOptions) {
		const n = rows[0]?.length ?? 0
		const isRound = look.wrap === true
		const wide = isRound ? n : Number.decrement(n)
		const last = Number.decrement(rows.length)
		const rim = look.rim ?? 1
		function point(i: number, j: number) {
			return rows[i]?.[j % n] ?? NONE
		}
		const ways = Array.makeBy(last, i =>
			Array.makeBy(wide, j => {
				const k = Number.increment(j)
				const l = Number.increment(i)
				const normal = this.quad(
					[point(i, j), point(i, k), point(l, k), point(l, j)],
					[paint(look.uv, i, j), paint(look.uv, i, k), paint(look.uv, l, k), paint(look.uv, l, j)],
					look.tint ?? WHITE
				)
				if (Predicate.isNotUndefined(look.back)) {
					this.quad(
						[point(i, k), point(i, j), point(l, j), point(l, k)],
						[
							paint(look.back.uv, i, k),
							paint(look.back.uv, i, j),
							paint(look.back.uv, l, j),
							paint(look.back.uv, l, k)
						],
						look.back.tint(i, j)
					)
				}
				return normal
			})
		)
		function way(i: number, j: number) {
			return ways[i]?.[j] ?? NONE
		}
		const columns = isRound ? wide : n
		forRange(0, last * columns, 1, step => {
			const i = Math.floor(step / columns)
			const j = step % columns
			const a = point(i, j)
			const b = point(Number.increment(i), j)
			if (isRound || (j > 0 && j < Number.decrement(n))) {
				this.line(a, b, way(i, Number.decrement(j + wide) % wide), Option.some(way(i, j)), look.fold?.(i, j) ?? -1)
			} else {
				this.line(a, b, way(i, Number.max(0, Number.decrement(j))), Option.none(), rim)
			}
		})
		forRange(0, rows.length * wide, 1, step => {
			const i = Math.floor(step / wide)
			const j = step % wide
			const a = point(i, j)
			const b = point(i, Number.increment(j))
			if (i > 0 && i < last) {
				this.line(a, b, way(Number.decrement(i), j), Option.some(way(i, j)), look.row ?? -1)
			} else if ((i === 0 ? look.head : look.foot) !== false) {
				this.line(a, b, way(Number.max(0, Number.decrement(i)), j), Option.none(), rim)
			}
		})
	}
}
