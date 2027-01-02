// What of the land one picture needs: which tiles at which size, which fields of props and sites. Near to far.
import {Array, Function, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Pieces, Tile} from './pieces.ts'
import type {Baked} from './terrain.ts'
import {BLADES, CELLS, MEADOW, REACHES, ROOT, SIDE} from './terrain.ts'

import {f32, forRange, larger, smaller} from '#rules/math.ts'
import {FIELD, PITCH} from '#rules/survey.ts'

// Last persistent roots fade at this radius.
const HORIZON = 720
// Metres around the middle where the authored shore stands in for the four finest tiles.
const COVE = 190
// Even at 23 m/s give the workers more than a second to cross a tile boundary.
const AHEAD = 32
// Metres held for the first steps while workers bake the full circle.
const STRIDE = 10
const PROPS = 280
// Reserve angular headroom even at the far edge. Fixed metre padding
// alone is exhausted within a few degrees on the outermost ring.
export const TURN = 0.4
const RANGE = Math.ceil((HORIZON + AHEAD) / (SIDE * ROOT))

const byDistance = Order.mapInput(Number.Order, (tile: Tile) => tile.distance)

// The fields around him, near to far.
const AROUND = pipe(
	Array.range(0, Number.decrement(17 * 17)),
	Array.map(k => ({da: (k % 17) - 8, db: Math.floor(k / 17) - 8})),
	Array.sortWith(one => one.da * one.da + one.db * one.db, Number.Order)
)

export type Sees = (x: number, z: number, r: number) => boolean
// One way down the tree of tiles.
type Walk = {
	// Whether the authored shore covers the middle.
	readonly cove: boolean
	// At the coarser of two sizes, before the finer is left.
	readonly eases: (x: number, z: number, step: number) => void
	readonly leaf: (x: number, z: number, step: number, d: number) => void
	readonly padding: number
	readonly sees: Sees
}
export type Shown = {readonly band: number; readonly lit: number; readonly near: number}
export type Field = Shown & {readonly props: Extract<Baked, {readonly props: unknown}>['props']}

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
	if (d < 16) return BLADES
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

	tiles(sees: Sees) {
		this.roots({
			cove: this.cove,
			eases: Function.constVoid,
			leaf: (x, z, step, d) => {
				this.draw(x, z, step, {d, sees})
			},
			padding: 0,
			sees
		})
		this.terrain = Array.sort(this.drawn, byDistance)
	}

	// All that the next turn or step may ask for, with both sizes wherever one gives way to the other.
	reserve(sees: Sees, options: {readonly landing: boolean}) {
		// On arrival, cover the first stride in the direction of the view first.
		// The rest of the walk (including a turn all the way round) bakes during play.
		if (options.landing) this.ahead(sees, STRIDE, {landing: true})
		this.ahead(Function.constTrue, AHEAD, {landing: false})
	}
	// A destination is only a guess until the server answers. Never make
	// the view at the point of departure wait on these jobs.
	approach(at: {readonly x: number; readonly yaw?: number; readonly z: number}) {
		this.begin(at.x, at.z)
		if (Predicate.isUndefined(at.yaw)) {
			this.ahead(Function.constTrue, STRIDE, {landing: false})
			return
		}
		const along = Math.cos(at.yaw)
		const across = Math.sin(at.yaw)
		this.ahead(
			(x, z, r) => {
				const dx = x - at.x
				const dz = z - at.z
				const depth = dx * across + dz * along
				return depth + r > -10 && Math.abs(dx * along - dz * across) < depth + r * 2 + 20
			},
			STRIDE,
			{landing: false}
		)
	}
	private ahead(sees: Sees, padding: number, options: {readonly landing: boolean}) {
		const hold = (x: number, z: number, step: number) => {
			const size = step * SIDE
			const a = x * PITCH
			const b = z * PITCH
			if (this.distance(a, b, size) < 48 + padding || sees(a + size / 2, b + size / 2, size * 0.72 + padding)) {
				this.pieces.hold(x, z, step, options)
			}
		}
		const edge = Math.abs(larger(Math.abs(this.x), Math.abs(this.z)) - COVE) < padding
		for (const cove of edge ? [true, false] : [this.cove]) {
			this.roots({
				cove,
				eases: hold,
				leaf: (x, z, step, d) => {
					if (step > 1 && d < step * SIDE * 1.65 + padding) eachQuarter(x, z, step, hold)
					hold(x, z, step)
				},
				padding,
				sees
			})
		}
		this.around((a, b, d) => {
			if (d <= PROPS + padding && (d < 52 + padding || sees(a * FIELD + 20, b * FIELD + 20, 38 + padding))) {
				this.pieces.hold(a, b, 0, options)
			}
		})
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
		if (d > HORIZON + walk.padding || this.rejects(a + size / 2, b + size / 2, {d, sees: walk.sees, size})) return
		const whole = step === 1 || d >= size * 1.65
		if (walk.cove && larger(a, b) <= 0 && smaller(a, b) >= -size) {
			if (step === 1) return
		} else if (whole) {
			walk.leaf(x, z, step, d)
			return
		} else if (d > size * 1.65 - walk.padding) {
			walk.eases(x, z, step)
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

	private draw(x: number, z: number, step: number, options: {readonly d: number; readonly sees: Sees}) {
		const size = step * SIDE
		const d: number = options.d
		const seen = d <= HORIZON && options.sees(x * PITCH + size / 2, z * PITCH + size / 2, size * 0.72)
		if (!seen) this.culled += 1
		if (!seen && d >= 48) return
		const tile = Option.getOrUndefined(this.pieces.need(x, z, step).tile)
		if (Predicate.isUndefined(tile)) return
		if (d < 48) this.shade[this.shade.length] = tile
		if (!seen) return
		tile.distance = d
		// A circle around the eye, as in the shader. Skip a band only
		// when even the nearest corner or edge is beyond its last blade.
		const dx = larger(0, Math.abs(x * PITCH + size / 2 - this.x) - size / 2)
		const dz = larger(0, Math.abs(z * PITCH + size / 2 - this.z) - size / 2)
		const nearest = Math.hypot(dx, dz)
		tile.corners = cornersAt(nearest)
		tile.count = Number.sumAll(Array.filter(tile.mesh.roots, (_, i) => nearest < (REACHES[i] ?? 0)))
		this.drawn[this.drawn.length] = tile
		if (tile.mesh.waterCount > 0) this.rivers[this.rivers.length] = tile
		if (d < MEADOW) this.meadow[this.meadow.length] = tile
	}

	private around(visit: (a: number, b: number, d: number) => void) {
		const u = Math.floor(this.x / FIELD)
		const v = Math.floor(this.z / FIELD)
		for (const one of AROUND) {
			const a = u + one.da
			const b = v + one.db
			visit(a, b, this.distance(a * FIELD, b * FIELD, FIELD))
		}
	}

	props(sees: Sees) {
		this.around((a, b, d) => {
			const near = d < 52
			if (near || (d <= PROPS && sees(a * FIELD + 20, b * FIELD + 20, 38))) {
				this.show(a, b, {band: innerBand(d), lit: 1, near: near ? 1 : 0})
			}
		})
	}

	// A field in its band, or under 0 the site that stands in it.
	show(a: number, b: number, shown: Shown) {
		const baked = Option.getOrUndefined(this.pieces.need(a, b, 0).baked)
		if (Predicate.isUndefined(baked) || !Predicate.hasProperty(baked, 'props')) return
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
