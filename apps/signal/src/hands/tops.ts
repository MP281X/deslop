// Look up the roofs around the player in four-metre squares. A place on an edge
// costs one landing check, no matter how many views include it.
import {Array, Struct, MutableHashMap, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {exactHypot} from '#rules/exact.ts'
import {onGrid} from '#rules/hook.ts'
import type {Land} from '#rules/land.ts'
import {larger, smaller} from '#rules/math.ts'
import {Roofs, bare, halfOf} from '#rules/roofs.ts'
import {Cut} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const GRID = 4
const SLACK = 1.5
const SIDES = [
	{along: true, turn: 1},
	{along: true, turn: -1},
	{along: false, turn: 1},
	{along: false, turn: -1}
] as const
const OFFSETS = Array.range(-16, 16)
const RINGS = pipe(
	OFFSETS,
	Array.flatMap(i => Array.map(OFFSETS, j => ({d: exactHypot(i, j) * GRID, i, j}))),
	Array.sortWith(Struct.get('d'), Number.Order)
)

export class Place {
	readonly at: Vec
	readonly along: number
	readonly to = new Vec()
	foot = 0
	until = 0
	far = 0
	checked = false
	bad = false
	ready = false
	measure(land: Land, lip: Lip) {
		this.checked = true
		const floor = land.floor(this.at.x + lip.out.x * 0.6, this.at.z + lip.out.z * 0.6, this.at.y)
		this.foot = Math.fround(floor)
		this.bad = this.at.y - floor < (Option.getOrUndefined(lip.solid.eave)?.drop ?? 1.6)
		return !this.bad
	}
	accepted() {
		return this.ready
	}
	accept() {
		this.ready = true
	}
	reject() {
		this.bad = true
	}
	defer(now: number, view: {readonly wide: boolean}) {
		if (view.wide) this.far = now + 900
		else this.until = now + 130
	}
	constructor(at: Vec, along: number) {
		this.at = at
		this.along = along
	}
}

export class Lip {
	readonly solid: Solid
	get height() {
		return Option.getOrUndefined(this.solid.eave)?.lip ?? this.at.y
	}
	readonly side: number
	readonly out: Vec
	readonly line: Vec
	readonly at: Vec
	readonly end: number
	readonly wide: number
	readonly step: number
	readonly places: readonly Place[]
	tick = 0
	constructor(solid: Solid, side: number, which: {readonly along: boolean; readonly turn: number}) {
		this.solid = solid
		this.side = side
		const [wide, deep] = halfOf(solid)
		const [right, , front] = solid.axes
		this.out = new Vec().scaled(which.along ? right : front, which.turn)
		this.line = which.along ? front : right
		this.end = larger(0, (which.along ? deep : wide) - 0.5)
		this.wide = which.along ? wide : deep
		this.at = new Vec().sum(solid.centre, this.out, this.wide)
		this.at.y = solid.y1
		const steps = Math.ceil((this.end * 2) / 0.25)
		this.step = steps > 0 ? (this.end * 2) / steps : 1
		this.places = Array.makeBy(Number.increment(steps), index => {
			const along = index * this.step - this.end
			return new Place(new Vec().sum(this.at, this.line, along), along)
		})
	}
}

type Cell = {readonly edges: Lip[]; readonly list: Solid[]}
type Part = {at: number; readonly cell: Cell; readonly i: number; readonly j: number; readonly raw: readonly Solid[]}
function key(i: number, j: number) {
	return i * 65_536 + j
}

function ray(a: number, b: number) {
	const d = b - a
	const i = Math.floor(a / GRID)
	const sign = d < 0 ? -1 : 1
	const flat = Math.abs(d) < 1e-9
	const next = sign > 0 ? Number.increment(i) : i
	return {
		at: flat ? 1e9 : (next * GRID - a) / d,
		end: Math.floor(b / GRID),
		i,
		sign,
		step: flat ? 1e9 : GRID / Math.abs(d)
	}
}

export class Tops {
	private readonly land: Land
	private readonly cut = new Cut()
	private readonly walls = Array.empty<Solid>()
	private readonly seen = new WeakMap<Solid, number>()
	private readonly cells = MutableHashMap.empty<number, Cell>()
	private readonly edges = new WeakMap<Solid, readonly Lip[]>()
	private readonly roofs: Roofs
	private readonly todo = Array.empty<Lip>()
	private pending = Option.none<Part>()
	private index = 0
	private place = 0
	private cx = 1e9
	private cz = 1e9
	private next = 0
	private fresh = true
	private x = 1e9
	private z = 1e9
	private readonly got = Array.empty<Lip>()
	private tick = 0
	private readonly done = {r: 0, x: 0, z: 0}
	moved = false

	constructor(land: Land) {
		this.land = land
		this.roofs = new Roofs(land)
	}

	make(x: number, z: number, radius: number, steps: number) {
		if (exactHypot(x - this.done.x, z - this.done.z) + radius < this.done.r) return false
		const i = Math.floor(x / GRID)
		const j = Math.floor(z / GRID)
		if (i !== this.cx || j !== this.cz) {
			this.cx = i
			this.cz = j
			this.next = 0
		}
		const left = MutableRef.make(steps)
		while (left.current > 0) {
			if (this.buildSquare(radius)) {
				MutableRef.decrement(left)
			} else if (this.index < this.todo.length) {
				if (this.checkNext()) MutableRef.decrement(left)
			} else {
				if (radius > this.done.r) {
					this.done.x = x
					this.done.z = z
					this.done.r = radius
				}
				return false
			}
		}
		return true
	}

	private buildSquare(radius: number) {
		const part = Option.getOrUndefined(this.pending)
		if (Predicate.isNotUndefined(part)) {
			const end = smaller(part.raw.length, part.at + 4)
			while (part.at < end) {
				const solid = part.raw[part.at]
				if (Predicate.isNotUndefined(solid)) this.measure(part, solid)
				part.at += 1
			}
			if (part.at >= part.raw.length) {
				MutableHashMap.set(this.cells, key(part.i, part.j), part.cell)
				this.pending = Option.none()
				this.fresh = true
			}
			return true
		}
		while (this.next < RINGS.length) {
			const offset = RINGS[this.next]
			if (Predicate.isUndefined(offset) || offset.d > radius) return false
			const i = this.cx + offset.i
			const j = this.cz + offset.j
			this.next += 1
			if (!MutableHashMap.has(this.cells, key(i, j))) {
				const raw = this.land.holds((i + 0.5) * GRID, (j + 0.5) * GRID, GRID * 0.7072 + 0.1)
				this.pending = Option.some({at: 0, cell: {edges: [], list: []}, i, j, raw})
				return true
			}
		}
		return false
	}

	private measure(part: Part, solid: Solid) {
		if (
			solid.x0 > Number.increment(part.i) * GRID + 0.1 ||
			solid.x1 < part.i * GRID - 0.1 ||
			solid.z0 > Number.increment(part.j) * GRID + 0.1 ||
			solid.z1 < part.j * GRID - 0.1
		) {
			return
		}
		const cell: Cell = part.cell
		cell.list[cell.list.length] = solid
		const [wide, deep] = halfOf(solid)
		if (bare(solid) || smaller(wide, deep) < 0.5) return
		const edges =
			this.edges.get(solid) ??
			Array.map(SIDES, (which, side) => {
				const lip = new Lip(solid, side, which)
				this.todo[this.todo.length] = lip
				return lip
			})
		this.edges.set(solid, edges)
		Array.forEach(edges, edge => {
			cell.edges[cell.edges.length] = edge
		})
	}

	private checkNext() {
		const lip = this.todo[this.index]
		const place = lip?.places[this.place]
		if (Predicate.isUndefined(lip) || Predicate.isUndefined(place)) {
			this.index += 1
			this.place = 0
			if (this.index === this.todo.length) {
				this.todo.length = 0
				this.index = 0
			}
			return false
		}
		this.place += 1
		return this.judge(lip, place)
	}

	judge(lip: Lip, place: Place) {
		if (place.bad || place.ready) return false
		if (!place.checked && !place.measure(this.land, lip)) return false
		for (const depth of [2, 0.8]) {
			const by = smaller(depth, lip.wide)
			const p = place.to.put(
				onGrid(place.at.x - lip.out.x * by),
				onGrid(place.at.y),
				onGrid(place.at.z - lip.out.z * by)
			)
			const walls = this.within(p, p, 0.7)
			if (Option.isNone(walls)) return true
			if (Option.exists(walls, close => this.roofs.isGood(p, close))) {
				place.accept()
				return true
			}
		}
		place.reject()
		return true
	}

	private cell(i: number, j: number) {
		return Option.getOrUndefined(MutableHashMap.get(this.cells, key(i, j)))
	}

	round(x: number, z: number) {
		this.moved = this.fresh || exactHypot(x - this.x, z - this.z) >= SLACK
		if (!this.moved) return this.got
		this.x = x
		this.z = z
		this.fresh = false
		this.tick += 1
		const r = 22 + SLACK
		this.got.length = 0
		const i = MutableRef.make(Math.floor((x - r) / GRID))
		while (i.current <= Math.floor((x + r) / GRID)) {
			const j = MutableRef.make(Math.floor((z - r) / GRID))
			while (j.current <= Math.floor((z + r) / GRID)) {
				const cell = this.cell(i.current, j.current)
				if (Predicate.isNotUndefined(cell)) this.collect(cell)
				MutableRef.increment(j)
			}
			MutableRef.increment(i)
		}
		return this.got
	}

	private collect(cell: Cell) {
		for (const edge of cell.edges) {
			if (edge.tick !== this.tick) {
				edge.tick = this.tick
				this.got[this.got.length] = edge
			}
		}
	}

	get empty() {
		return MutableHashMap.size(this.cells) === 0
	}

	// Follow the ray square by square. Don't offer a cut through unloaded ground.
	met(from: Vec, to: Vec, r: number) {
		const x = ray(from.x, to.x)
		const z = ray(from.z, to.z)
		const left = MutableRef.make(Math.abs(x.end - x.i) + Math.abs(z.end - z.i))
		while (left.current >= 0) {
			const cell = this.cell(x.i, z.i)
			if (Predicate.isUndefined(cell) || Array.some(cell.list, solid => this.cut.through(solid, from, to, r))) {
				return true
			}
			const first = x.at < z.at ? x : z
			first.i += first.sign
			first.at += first.step
			MutableRef.decrement(left)
		}
		return false
	}

	within(from: Vec, to: Vec, r: number) {
		const x0 = smaller(from.x, to.x) - r
		const x1 = larger(from.x, to.x) + r
		const z0 = smaller(from.z, to.z) - r
		const z1 = larger(from.z, to.z) + r
		this.walls.length = 0
		this.tick += 1
		const i = MutableRef.make(Math.floor(x0 / GRID))
		while (i.current <= Math.floor(x1 / GRID)) {
			const j = MutableRef.make(Math.floor(z0 / GRID))
			while (j.current <= Math.floor(z1 / GRID)) {
				const cell = this.cell(i.current, j.current)
				if (Predicate.isUndefined(cell)) return Option.none<readonly Solid[]>()
				Array.forEach(cell.list, solid => {
					if (solid.x0 < x1 && solid.x1 > x0 && solid.z0 < z1 && solid.z1 > z0 && this.seen.get(solid) !== this.tick) {
						this.seen.set(solid, this.tick)
						this.walls[this.walls.length] = solid
					}
				})
				MutableRef.increment(j)
			}
			MutableRef.increment(i)
		}
		return Option.some<readonly Solid[]>(this.walls)
	}
}
