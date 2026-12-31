// What of the land one picture needs: which tiles at which size, which fields of props and sites. Near to far.
import {Array, Function, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Pieces, Queue, Tile} from './pieces.ts'
import type {Staging} from './props.ts'
import {CELLS, MEADOW, ROOT, SIDE} from './terrain.ts'

import {f32, forRange, larger, smaller} from '#rules/math.ts'
import {FIELD, PITCH} from '#rules/watershed.ts'

// Last persistent roots fade at this radius.
const HORIZON = 720
// Metres around the middle where the authored shore stands in for the four finest tiles.
const COVE = 190
// Of the props around him.
const PROPS = 286
// Reserve angular headroom even at the far edge. Fixed metre padding
// alone is exhausted within a few degrees on the outermost ring.
export const TURN = 0.4
const RANGE = Math.ceil((HORIZON + 8) / (SIDE * ROOT))

const byDistance = Order.mapInput(Number.Order, (tile: Tile) => tile.distance)

// Two-level grid, traversed in near-to-far blocks. Reject a block
// before looking at any of its nine fields, regardless of occupancy.
function offsets(side: number) {
	const half = Math.floor(side / 2)
	return pipe(
		Array.range(0, Number.decrement(side * side)),
		Array.map(k => ({da: (k % side) - half, db: Math.floor(k / side) - half})),
		Array.sortWith(one => one.da * one.da + one.db * one.db, Number.Order)
	)
}
const BLOCKS = offsets(7)
const NINE = offsets(3)

export type Sees = (x: number, z: number, r: number) => boolean
// One way down the tree of tiles.
type Walk = {
	// Whether the authored shore covers the middle.
	readonly cove: boolean
	readonly leaf: (x: number, z: number, step: number, d: number) => void
	// Where the parent of a cut waits.
	readonly queue: Queue
	readonly sees: Sees
}
export type Shown = {readonly band: number; readonly lit: number; readonly near: number}
export type Field = Shown & {readonly props: Staging}

// Of the ground, whatever the height.
export function seesFrom(x: number, z: number, view: Float32Array) {
	const spread = 1 + Math.hypot(f32(view, 0), f32(view, 8))
	const lean = 14 + Math.abs(f32(view, 7)) * 120
	return (u: number, v: number, r: number) => {
		const dx = u - x
		const dz = v - z
		const depth = f32(view, 3) * dx + f32(view, 11) * dz
		const side = f32(view, 0) * dx + f32(view, 8) * dz
		return depth + r > -10 && Math.abs(side) <= depth + r * spread + lean
	}
}

function cornersAt(d: number) {
	if (d < 16) return 72
	if (d < 28) return 48
	return d < 52 ? 24 : 12
}

function innerBand(d: number) {
	if (d < 52) return 0
	if (d < 145) return 52
	return d < 156 ? 145 : 156
}

// A tile covers its four children exactly.
function eachQuarter(x: number, z: number, step: number, visit: (x: number, z: number, step: number) => void) {
	const half = step / 2
	const span = CELLS * half
	visit(x, z, half)
	visit(x + span, z, half)
	visit(x, z + span, half)
	visit(x + span, z + span, half)
}

export class Survey {
	terrain: readonly Tile[] = []
	private readonly drawn = Array.empty<Tile>()
	// Of those, the ones with grass and crowns, in the order of the walk.
	readonly meadow = Array.empty<Tile>()
	readonly rivers = Array.empty<Tile>()
	readonly shade = Array.empty<Tile>()
	readonly fields = Array.empty<Field>()
	count = 0
	// The props are not those of the last picture.
	changed = false
	cove = false
	culled = 0
	private x = 0
	private z = 0
	private readonly pieces: Pieces

	constructor(pieces: Pieces) {
		this.pieces = pieces
	}

	begin(x: number, z: number) {
		for (const list of [this.drawn, this.meadow, this.rivers, this.shade]) list.length = 0
		const cove = larger(Math.abs(x), Math.abs(z)) < COVE
		this.changed ||= cove !== this.cove
		this.cove = cove
		this.count = 0
		this.culled = 0
		this.x = x
		this.z = z
	}

	// Of a square, from its nearest side.
	private distance(x: number, z: number, size: number) {
		return larger(Math.abs(x + size / 2 - this.x), Math.abs(z + size / 2 - this.z)) - size / 2
	}

	tiles(sees: Sees, options: {readonly travels: boolean}) {
		this.roots({
			cove: this.cove,
			leaf: (x, z, step, d) => {
				this.draw(x, z, step, {d, sees})
			},
			queue: this.pieces.ahead,
			sees
		})
		if (options.travels) {
			this.roots({
				cove: this.cove,
				leaf: (x, z, step, d) => {
					this.finer(x, z, step, {d, queue: this.pieces.rear})
					this.pieces.ask(x, z, step, this.pieces.rear)
				},
				queue: this.pieces.rear,
				sees: Function.constTrue
			})
			this.changeover()
		}
		this.terrain = Array.sort(this.drawn, byDistance)
	}

	// The authored shore replaces four fine cells. Preheat the other
	// subdivision of their parents on either side of the changeover.
	private changeover() {
		if (Math.abs(larger(Math.abs(this.x), Math.abs(this.z)) - COVE) >= 14) return
		const other: Walk = {
			cove: !this.cove,
			leaf: (x, z, step) => {
				this.pieces.ask(x, z, step, this.pieces.rear)
			},
			queue: this.pieces.rear,
			sees: Function.constTrue
		}
		for (const a of [-CELLS * ROOT, 0]) {
			for (const b of [-CELLS * ROOT, 0]) this.walk(a, b, ROOT, other)
		}
	}

	private roots(walk: Walk) {
		const i = Math.floor(this.x / (SIDE * ROOT))
		const j = Math.floor(this.z / (SIDE * ROOT))
		forRange(i - RANGE, Number.increment(i + RANGE), a =>
			forRange(j - RANGE, Number.increment(j + RANGE), b => this.walk(a * CELLS * ROOT, b * CELLS * ROOT, ROOT, walk))
		)
	}

	private walk(x: number, z: number, step: number, walk: Walk) {
		const size = step * SIDE
		const a = x * PITCH
		const b = z * PITCH
		const d = this.distance(a, b, size)
		if (d > HORIZON + 8 || this.rejects(a + size / 2, b + size / 2, {d, sees: walk.sees, size})) return
		const whole = step === 1 || d >= size * 1.65
		if (walk.cove && larger(a, b) <= 0 && smaller(a, b) >= -size) {
			if (step === 1) return
		} else if (whole) {
			walk.leaf(x, z, step, d)
			return
		} else if (d > size * 1.65 - 6) {
			this.pieces.ask(x, z, step, walk.queue)
		}
		eachQuarter(x, z, step, (u, v, half) => {
			this.walk(u, v, half, walk)
		})
	}

	// A padded cone keeps the next turn in flight; shadow casters are
	// needed behind the camera as well. Never descend a wholly rejected root.
	private rejects(x: number, z: number, tile: {readonly d: number; readonly sees: Sees; readonly size: number}) {
		if (tile.d < 56 || tile.sees(x, z, tile.size * 0.72 + 28 + tile.d * TURN)) return false
		this.culled += 1
		return true
	}

	// Ask for all four children before crossing the boundary to them.
	private finer(x: number, z: number, step: number, options: {readonly d: number; readonly queue: Queue}) {
		if (step === 1 || options.d >= step * SIDE * 1.65 + 6) return
		eachQuarter(x, z, step, (u, v, half) => {
			this.pieces.ask(u, v, half, options.queue)
		})
	}

	private draw(x: number, z: number, step: number, options: {readonly d: number; readonly sees: Sees}) {
		const size = step * SIDE
		const d: number = options.d
		const seen = d <= HORIZON && options.sees(x * PITCH + size / 2, z * PITCH + size / 2, size * 0.72)
		this.finer(x, z, step, {d, queue: this.pieces.ahead})
		const tile = Option.getOrUndefined(
			this.pieces.ask(x, z, step, seen || d < 48 ? this.pieces.needed : this.pieces.ahead).tile
		)
		if (Predicate.isUndefined(tile)) return
		if (d < 48) this.shade[this.shade.length] = tile
		if (!seen) {
			this.culled += 1
			return
		}
		tile.distance = d
		tile.corners = cornersAt(d)
		this.drawn[this.drawn.length] = tile
		if (tile.waterCount > 0) this.rivers[this.rivers.length] = tile
		if (d < MEADOW) this.meadow[this.meadow.length] = tile
	}

	props(sees: Sees, options: {readonly travels: boolean}) {
		const u = Math.floor(this.x / FIELD)
		const v = Math.floor(this.z / FIELD)
		for (const block of BLOCKS) {
			const a = u + block.da * 3
			const b = v + block.db * 3
			if (
				this.distance(Number.decrement(a) * FIELD, Number.decrement(b) * FIELD, FIELD * 3) < 52 ||
				sees(a * FIELD + 20, b * FIELD + 20, 244)
			) {
				for (const one of NINE) this.field(a + one.da, b + one.db, sees)
			}
		}
		if (!options.travels) return
		forRange(u - 8, u + 9, a =>
			forRange(v - 8, v + 9, b => {
				if (this.distance(a * FIELD, b * FIELD, FIELD) <= PROPS) this.pieces.ask(a, b, 0, this.pieces.rear)
			})
		)
	}

	private field(a: number, b: number, sees: Sees) {
		const d = this.distance(a * FIELD, b * FIELD, FIELD)
		const near = d < 52
		if (d > PROPS || (!near && !sees(a * FIELD + 20, b * FIELD + 20, 72 + d * TURN))) return
		const seen = near || (d <= 280 && this.inReach(a, b) && sees(a * FIELD + 20, b * FIELD + 20, 38))
		this.show(a, b, {band: innerBand(d), lit: 1, near: near ? 1 : 0}, seen ? this.pieces.needed : this.pieces.ahead)
	}

	private inReach(a: number, b: number) {
		return a >= Math.floor(this.x / FIELD) - 7 && b >= Math.floor(this.z / FIELD) - 7
	}

	// A field in its band, or under 0 the site that stands in it.
	show(a: number, b: number, shown: Shown, queue: Queue) {
		const baked = Option.getOrUndefined(this.pieces.ask(a, b, 0, queue).baked)
		if (queue !== this.pieces.needed || Predicate.isUndefined(baked) || !Predicate.hasProperty(baked, 'props')) return
		const last = this.fields[this.count]
		if (last?.props !== baked.props || last.band !== shown.band || last.near !== shown.near || last.lit !== shown.lit) {
			this.fields[this.count] = {...shown, props: baked.props}
			this.changed = true
		}
		this.count += 1
	}

	end() {
		this.changed ||= this.count !== this.fields.length
		this.fields.length = this.count
	}
}
