// Eyes and feet do not see the same town. The eye meets the slopes down
// to their foundations, and the sheets, flags and leaves above the street.
// A number shared by several pieces is the whole parasol or lantern to open.
import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import type {City} from '#rules/city.ts'
import type {Land} from '#rules/land.ts'
import {atNum, forRange, larger, nearbyCells, smaller} from '#rules/math.ts'
import {Parcel} from '#rules/parcel.ts'
import {Solid} from '#rules/solid.ts'
import type {Cut} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const WIDTH = 26
const SIDE = 8

export type Scenery = {readonly ground: Land['ground']; readonly near: Land['near']; readonly start: Land['start']}

function point(row: Float64Array, at: number) {
	return new Vec(atNum(row, at), atNum(row, Number.increment(at)), atNum(row, at + 2))
}

export class Panel extends Solid {
	readonly group: Solid
	readonly large: boolean
	readonly sheet: boolean
	private readonly planes: Float64Array
	constructor(row: Float64Array, name: string, planes: Float64Array, group: Option.Option<Solid>) {
		super(
			{
				axes: [point(row, 11), point(row, 14), point(row, 17)],
				centre: point(row, 5),
				half: point(row, 8),
				moves: false,
				name,
				prop: false,
				radius: atNum(row, 4),
				stand: false
			},
			Option.none(),
			Option.some({
				x0: atNum(row, 20),
				x1: atNum(row, 21),
				y0: atNum(row, 22),
				y1: atNum(row, 23),
				z0: atNum(row, 24),
				z1: atNum(row, 25)
			})
		)
		this.large = atNum(row, 1) > 0
		this.group = Option.getOrElse(group, () => this)
		this.planes = planes
		this.sheet = planes.byteLength > 0
	}
	move(rest: Panel, by: Vec) {
		this.follow(rest, by)
		if (!this.sheet) return
		for (const i of [0, 4, 8, 12, 16]) {
			this.planes[i + 3] =
				atNum(rest.planes, i + 3) +
				atNum(rest.planes, i) * by.x +
				atNum(rest.planes, Number.increment(i)) * by.y +
				atNum(rest.planes, i + 2) * by.z
		}
	}
	private offset(i: number, p: Vec) {
		return (
			atNum(this.planes, i) * p.x +
			atNum(this.planes, Number.increment(i)) * p.y +
			atNum(this.planes, i + 2) * p.z -
			atNum(this.planes, i + 3)
		)
	}
	distance(at: Vec) {
		// Five planes for each sheet. Do not allocate a counter for every lens sample.
		const ends = larger(this.offset(0, at), this.offset(4, at))
		const sides = larger(this.offset(8, at), this.offset(12, at))
		return larger(larger(ends, sides), this.offset(16, at))
	}
	crosses(cut: Cut, a: Vec, b: Vec, r: number) {
		const span: Cut = cut
		span.from = 0
		span.to = 1
		for (const i of [0, 4, 8, 12, 16]) {
			const p = this.offset(i, a) - r
			const q = this.offset(i, b) - r
			if (p >= 0 && q >= 0) return false
			if (p > 0) span.from = larger(span.from, p / (p - q))
			else if (q > 0) span.to = smaller(span.to, p / (p - q))
			if (span.from >= span.to) return false
		}
		return true
	}
}

function key(i: number, j: number) {
	return (i + 4096) * 8192 + j + 4096
}

export class CityView implements Scenery {
	private readonly land: City
	private readonly rows: Float64Array
	private readonly planes: Float64Array
	private readonly names: readonly string[]
	private readonly panels = Array.empty<Panel>()
	private readonly cells = MutableHashMap.empty<number, number[]>()
	private readonly seen: Uint32Array
	private readonly hull: readonly {readonly offset: Vec; readonly panel: Panel; readonly rest: Panel}[]
	private turn = 0
	constructor(land: City, buffer: ArrayBuffer) {
		this.land = land
		const parts = new Parcel(buffer)
		this.names = parts.names()
		const bounds = parts.words()
		const groups = atNum(bounds, 0)
		const end = atNum(bounds, 1)
		this.rows = parts.doubles()
		this.planes = parts.doubles()
		this.seen = new Uint32Array(this.rows.length / WIDTH)
		this.hull = Array.makeBy(this.seen.length - end, i => {
			const j = end + i
			const row = this.rows.subarray(j * WIDTH, Number.increment(j) * WIDTH)
			const first = atNum(row, 3)
			const planes = new Float64Array(first < 0 ? 0 : 20)
			if (first >= 0) planes.set(this.planes.subarray(first, first + 20))
			const support = j < atNum(bounds, 2) ? 'deck' : 'lift'
			return {
				offset: land.road.works.offset(j < atNum(bounds, 2) ? 0 : 5),
				panel: new Panel(row, first < 0 ? 'cable' : support, planes, Option.none()),
				rest: this.panel(j)
			}
		})
		forRange(groups, end, j => {
			const p = j * WIDTH + 20
			forRange(
				Math.floor(atNum(this.rows, p) / SIDE),
				Number.increment(Math.floor(atNum(this.rows, Number.increment(p)) / SIDE)),
				x => {
					forRange(
						Math.floor(atNum(this.rows, p + 4) / SIDE),
						Number.increment(Math.floor(atNum(this.rows, p + 5) / SIDE)),
						z => {
							const list = this.cell(key(x, z))
							list[list.length] = j
						}
					)
				}
			)
		})
	}
	// The hull and lift move separately. Keep the same planes for the lifetime of a fade.
	sync() {
		this.land.road.sync()
		for (const face of this.hull) {
			face.panel.move(face.rest, face.offset)
			// A cable travels with the hull, but its lower end rides the lift.
			if (face.panel.radius > 0) {
				const rise = this.land.road.works.offset(5).y
				face.panel.y0 += rise
				face.panel.centre.y += rise / 2
				face.panel.half.y = face.rest.half.y - rise / 2
			}
		}
	}
	private cell(id: number) {
		return pipe(
			this.cells,
			MutableHashMap.get(id),
			Option.getOrElse(() => {
				const empty = Array.empty<number>()
				MutableHashMap.set(this.cells, id, empty)
				return empty
			})
		)
	}
	get start() {
		return this.land.start
	}
	ground(x: number, z: number) {
		return this.land.ground(x, z)
	}
	private panel(j: number): Panel {
		const cached = this.panels[j]
		if (Predicate.isNotUndefined(cached)) return cached
		const row = this.rows.subarray(j * WIDTH, Number.increment(j) * WIDTH)
		const first = atNum(row, 3)
		const group = atNum(row, 2)
		const wall = new Panel(
			row,
			this.names[atNum(row, 0)] ?? 'wall',
			first < 0 ? this.planes.subarray(0, 0) : this.planes.subarray(first, first + 20),
			group < 0 ? Option.none() : Option.some(this.panel(group))
		)
		this.panels[j] = wall
		return wall
	}
	private consider(j: number, x: number, z: number, r: number, list: Solid[]) {
		if (this.seen[j] === this.turn) return
		this.seen[j] = this.turn
		const p = j * WIDTH + 20
		const dx = larger(0, larger(atNum(this.rows, p) - x, x - atNum(this.rows, Number.increment(p))))
		const dz = larger(0, larger(atNum(this.rows, p + 4) - z, z - atNum(this.rows, p + 5)))
		if (dx * dx + dz * dz < r * r) {
			const result: Solid[] = list
			result[result.length] = this.panel(j)
		}
	}
	near(x: number, z: number, r: number) {
		const out = this.land.road.line.metres(x, z) >= 98 ? this.land.near(x, z, r) : Array.empty<Solid>()
		for (const face of this.hull) {
			if (
				Math.hypot(face.panel.centre.x - x, face.panel.centre.z - z) <
				r + Math.hypot(face.panel.half.x, face.panel.half.z)
			) {
				out[out.length] = face.panel
			}
		}
		this.turn = Number.increment(this.turn)
		nearbyCells(x, z, r, SIDE, (i, j) => {
			pipe(
				this.cells,
				MutableHashMap.get(key(i, j)),
				Option.map(parts => {
					for (const id of parts) this.consider(id, x, z, r, out)
				})
			)
		})
		return out
	}
}
