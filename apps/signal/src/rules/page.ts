// Which solids are where: one field cut into cells, and in each cell every solid that touches it, whichever field drew
// it, by height. Feet read them from the highest down, heads from the lowest up, so that both stop at the first.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import {clamp, f64, forRange, larger, smaller} from './math.ts'
import type {Area, Solid} from './solid.ts'
import {FIELD} from './survey.ts'

const ACROSS = 16
const CELL = FIELD / ACROSS
// Metres round a cell that its own list covers.
export const CLOSE = 2.5

// A solid and the field that drew it.
export type Piece = {readonly i: number; readonly j: number; readonly solid: Solid}

export type Give = (solid: Solid) => void
// A piece of ground and the fields it lies in.
export type Span = Area & {readonly i0: number; readonly i1: number; readonly j0: number; readonly j1: number}
function isInside(piece: Piece, span: Span) {
	return clamp(piece.i, span.i0, span.i1) === piece.i && clamp(piece.j, span.j0, span.j1) === piece.j
}

const fromTop = Order.mapInput(Number.Order, (piece: Piece) => -piece.solid.y1)
const fromBelow = Order.mapInput(Number.Order, (piece: Piece) => piece.solid.y0)

export class Page {
	readonly i: number
	readonly j: number
	// Its own and those of other fields that reach into it or close to it, field by field.
	private readonly pieces: readonly Piece[]
	// Where each of them begins and ends, side by side: a fight asks for all of them all the time.
	private readonly bounds: Float64Array
	private index = Option.none<{
		readonly floors: readonly (readonly Piece[])[]
		readonly nearby: readonly (readonly Piece[])[]
		readonly roofs: readonly (readonly Piece[])[]
	}>()

	private isClose(solid: Solid) {
		const x = this.i * FIELD
		const z = this.j * FIELD
		return (
			solid.x1 >= x - CLOSE && solid.x0 <= x + FIELD + CLOSE && solid.z1 >= z - CLOSE && solid.z0 <= z + FIELD + CLOSE
		)
	}
	constructor(at: {readonly i: number; readonly j: number}, around: readonly Piece[]) {
		this.i = at.i
		this.j = at.j
		// What it drew itself is its own to give wherever that lies: a rail may stand wholly in the next field.
		this.pieces = Array.filter(around, one => (one.i === at.i && one.j === at.j) || this.isClose(one.solid))

		this.bounds = Float64Array.from(
			Array.flatMap(this.pieces, one => [one.solid.x0, one.solid.x1, one.solid.z0, one.solid.z1])
		)
	}
	// A long sightline can cross dozens of fields. Only footsteps and close contacts need a cell index.
	private get cells() {
		const kept = Option.getOrUndefined(this.index)
		if (Predicate.isNotUndefined(kept)) return kept
		const close = Array.filter(this.pieces, one => this.isClose(one.solid))
		const cells = {
			floors: this.cut(
				pipe(
					close,
					Array.filter(one => one.solid.stand),
					Array.sort(fromTop)
				),
				0
			),
			nearby: this.cut(close, CLOSE),
			roofs: this.cut(Array.sort(close, fromBelow), 0)
		}
		this.index = Option.some(cells)
		return cells
	}

	private cut(pieces: readonly Piece[], margin: number) {
		const cells = Array.makeBy(ACROSS * ACROSS, () => Array.empty<Piece>())
		for (const piece of pieces) {
			const solid: Solid = piece.solid
			forRange(this.column(solid.x0 - margin), Number.increment(this.column(solid.x1 + margin)), a => {
				forRange(this.row(solid.z0 - margin), Number.increment(this.row(solid.z1 + margin)), b => {
					const cell = cells[a * ACROSS + b] ?? []
					cell[cell.length] = piece
				})
			})
		}
		return cells
	}

	private column(x: number) {
		return larger(0, smaller(Number.decrement(ACROSS), Math.floor(x / CELL) - this.i * ACROSS))
	}

	private row(z: number) {
		return larger(0, smaller(Number.decrement(ACROSS), Math.floor(z / CELL) - this.j * ACROSS))
	}

	// All of a span that reaches no more than `CLOSE` metres from its middle, which lies in this field.
	closeTo(span: Span, own: Give, guest: Give) {
		const cell = this.column((span.x0 + span.x1) / 2) * ACROSS + this.row((span.z0 + span.z1) / 2)
		for (const piece of this.cells.nearby[cell] ?? []) {
			const solid: Solid = piece.solid
			if (solid.x0 < span.x1 && solid.x1 > span.x0 && solid.z0 < span.z1 && solid.z1 > span.z0) {
				;(isInside(piece, span) ? own : guest)(solid)
			}
		}
	}

	// What of a span is this field's to give: its own, and guests from outside whom no field before it has given.
	within(span: Span, own: Give, guest: Give) {
		forRange(0, this.pieces.length, nth => {
			const at = nth * 4
			if (
				f64(this.bounds, at) >= span.x1 ||
				f64(this.bounds, 1 + at) <= span.x0 ||
				f64(this.bounds, 2 + at) >= span.z1 ||
				f64(this.bounds, 3 + at) <= span.z0
			) {
				return
			}
			const piece = this.pieces[nth]
			if (Predicate.isUndefined(piece)) return
			if (piece.i === this.i && piece.j === this.j) own(piece.solid)
			else if (!isInside(piece, span) && this.isFirst(piece.solid, span)) guest(piece.solid)
		})
	}

	private isFirst(solid: Solid, span: Span) {
		return (
			this.i === larger(span.i0, Math.floor(solid.x0 / FIELD)) &&
			this.j === larger(span.j0, Math.floor(solid.z0 / FIELD))
		)
	}

	// The highest top under a ceiling, `ground` where none is higher.
	floor(x: number, z: number, ground: number, ceiling: number) {
		for (const piece of this.cells.floors[this.column(x) * ACROSS + this.row(z)] ?? []) {
			const solid: Solid = piece.solid
			if (solid.y1 <= ground) return ground
			if (solid.y1 <= ceiling && solid.beside(x, z, 0) && solid.covers(x, z)) return solid.y1
		}
		return ground
	}

	// The lowest underside above a height.
	roof(x: number, z: number, y: number) {
		for (const piece of this.cells.roofs[this.column(x) * ACROSS + this.row(z)] ?? []) {
			const solid: Solid = piece.solid
			if (solid.y0 > y && solid.beside(x, z, 0) && solid.covers(x, z)) return solid.y0
		}
		return Infinity
	}
}
