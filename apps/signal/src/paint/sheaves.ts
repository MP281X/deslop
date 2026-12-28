// Each six-metre patch is in low-discrepancy order. A shorter prefix still
// covers the whole patch. The three meshes share tips as they change shape.
import {Array, Number} from 'effect'

import type {CameraTuple} from '#render/engine.ts'
import {atNum, larger, smaller, smooth} from '#rules/math.ts'
import type {Parcel} from '#rules/parcel.ts'

const LIMIT = 4096
const REACH = 18

class Patch {
	readonly x: number
	readonly z: number
	readonly first: number
	readonly end: number
	distance = 0
	measure(x: number, z: number) {
		this.distance = Math.hypot(x, z)
	}
	constructor(row: Float32Array, i: number) {
		this.x = atNum(row, i)
		this.z = atNum(row, Number.increment(i))
		this.first = atNum(row, i + 2)
		this.end = atNum(row, i + 3)
	}
}

export class Run {
	readonly start: number
	readonly corners: number
	readonly rows = new Float32Array(LIMIT * 8)
	count = 0
	from = 0
	constructor(indices: Uint32Array, i: number) {
		this.start = atNum(indices, 2 * i)
		this.corners = atNum(indices, Number.increment(2 * i))
	}
	place(row: Float32Array, i: number, level: number, grown: number, width: number) {
		if (this.count >= LIMIT) return
		const off = this.count * 8
		this.rows[off] = atNum(row, i)
		this.rows[Number.increment(off)] = atNum(row, Number.increment(i))
		this.rows[off + 2] = atNum(row, i + 2)
		this.rows[off + 3] = level
		this.rows[off + 5] = grown
		this.rows[off + 6] = width
		this.rows[off + 7] = atNum(row, i + 4)
		this.count += 1
	}
}

export class Sheaves {
	private readonly patches: readonly Patch[]
	private readonly plants: Float32Array
	readonly runs: readonly Run[]
	readonly data = new Float32Array(LIMIT * 8)
	private x = 0
	private z = 0
	private sin = 0
	private cos = 1
	private width = 0
	private side = 0
	constructor(parcel: Parcel) {
		const indices = parcel.words()
		this.runs = Array.makeBy(3, i => new Run(indices, i))
		const cells = parcel.floats()
		this.patches = Array.makeBy(cells.length / 4, i => new Patch(cells, 4 * i))
		this.plants = parcel.floats()
	}
	private visible(p: Patch) {
		const x = p.x - this.x
		const z = p.z - this.z
		const f = x * this.sin + z * this.cos
		p.measure(x, z)
		return f >= -5 && p.distance <= REACH + 5 && Math.abs(x * this.cos - z * this.sin) <= f * this.width + 5 * this.side
	}
	private plant(i: number, share: number) {
		const x = atNum(this.plants, i) - this.x
		const z = atNum(this.plants, Number.increment(i)) - this.z
		const f = x * this.sin + z * this.cos
		const d = Math.hypot(x, z)
		if (
			d >= REACH ||
			(f < 0.3 && d > 2) ||
			Math.abs(x * this.cos - z * this.sin) > larger(f, 0) * this.width + 0.9 * this.side
		) {
			return
		}
		const k = 1 - smooth(d, 6, REACH)
		const grown = k * smooth(k, share * 0.9, share * 1.05 + 0.001) * smooth(d, 0.8, 1.9)
		if (grown <= 0) return
		const level = (d >= 7.2 ? 1 : 0) + (d >= 13.7 ? 1 : 0)
		this.runs[level]?.place(this.plants, i, level, grown, smaller(2.8, k ** -0.3))
	}
	private patch(p: Patch) {
		const most = 1 - smooth(larger(0, p.distance - 4.3), 6, REACH)
		const row = {i: p.first}
		while (row.i < p.end) {
			const share = atNum(this.plants, row.i + 3)
			if (share * 0.9 > most) break
			this.plant(row.i, share)
			row.i += 5
		}
	}
	look(cam: CameraTuple, aspect: number) {
		this.x = cam[0] - 62
		this.z = cam[2] - 147
		this.sin = Math.sin(cam[3])
		this.cos = Math.cos(cam[3])
		this.width = (Math.tan(cam[5] / 2) * aspect) / larger(0.3, Math.cos(cam[4]))
		this.side = Math.hypot(1, this.width)
		for (const run of this.runs) run.count = 0
		const visible = Array.filter(this.patches, p => this.visible(p))
		for (const p of Array.sortWith(visible, patch => patch.distance, Number.Order)) this.patch(p)
		const total = {n: 0}
		for (const run of this.runs) {
			run.from = total.n
			run.count = smaller(run.count, LIMIT - total.n)
			this.data.set(run.rows.subarray(0, run.count * 8), total.n * 8)
			total.n += run.count
		}
		return total.n
	}
}
