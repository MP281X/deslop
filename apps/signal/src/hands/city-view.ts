// Eyes and feet do not see the same town. The eye meets the slopes down
// to their foundations, and the sheets, flags and leaves above the street.
// A number shared by several pieces is the whole parasol or lantern to open.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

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
		super({
			axes: [point(row, 11), point(row, 14), point(row, 17)],
			centre: point(row, 5),
			half: point(row, 8),
			moves: false,
			name,
			prop: false,
			radius: atNum(row, 4),
			stand: false
		})
		this.large = atNum(row, 1) > 0
		this.group = Option.getOrElse(group, () => this)
		this.planes = planes
		this.sheet = planes.byteLength > 0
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
		const d = {value: -1e9}
		forRange(0, 5, n => {
			d.value = larger(d.value, this.offset(n * 4, at))
		})
		return d.value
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
	private readonly land: Land
	private readonly rows: Float64Array
	private readonly planes: Float64Array
	private readonly names: readonly string[]
	private readonly panels = MutableHashMap.empty<number, Panel>()
	private readonly cells = MutableHashMap.empty<number, number[]>()
	private readonly seen: Uint32Array
	private turn = 0
	constructor(land: Land, buffer: ArrayBuffer) {
		this.land = land
		const parts = new Parcel(buffer)
		this.names = parts.names()
		const groups = atNum(parts.words(), 0)
		this.rows = parts.doubles()
		this.planes = parts.doubles()
		this.seen = new Uint32Array(this.rows.length / WIDTH)
		forRange(groups, this.seen.length, j => {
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
		return pipe(
			this.panels,
			MutableHashMap.get(j),
			Option.getOrElse(() => {
				const row = this.rows.subarray(j * WIDTH, Number.increment(j) * WIDTH)
				const first = atNum(row, 3)
				const group = atNum(row, 2)
				const wall = new Panel(
					row,
					this.names[atNum(row, 0)] ?? 'wall',
					first < 0 ? this.planes.subarray(0, 0) : this.planes.subarray(first, first + 20),
					group < 0 ? Option.none() : Option.some(this.panel(group))
				)
				MutableHashMap.set(this.panels, j, wall)
				return wall
			})
		)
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
		this.turn = Number.increment(this.turn)
		const out = Array.empty<Solid>()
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
