import {Array, Number, MutableHashMap} from 'effect'

import type {BallTest} from './bundle.ts'
import type {ResidentSlot} from './streams.ts'
import type {Anchor} from './sun.ts'
import type {Brush} from './tape.ts'
import {apart} from './triple.ts'

import {clamp, f32, f64, forRange, isFiniteNumber, larger, smaller, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Parcel} from '#rules/parcel.ts'

// Doubles a plant is described by, and what each of them is.
const WIDTH = 25
const AT = {
	big: 22,
	blade: 24,
	clumpAt: 20,
	clumps: 19,
	fly: 13,
	kind: 6,
	leafAt: 14,
	leaves: 12,
	mid: 21,
	scale: 3,
	shape: 7,
	slope: 5,
	top: 11,
	turn: 4,
	wall: 23,
	wood: 15,
	woodAt: 16,
	woodFar: 17,
	woodFarAt: 18
} as const
// Floats a plant takes on the card, and what the drawing itself looks up there.
const ROW = 20
const FAR = 8
const MAP = 10
const SHADE = 16
const LONG = 18
// Metres round the middle of the sun's map in which plants are drawn into it.
const SUNNY = 21
// Metres from which a leaf is drawn without its fold.
const PLAIN = 12
// Plants whose shadow is laid over the ground again in one picture.
const TENDED = 6
// The number of the wood's first corner in the programs it shares with the leaves and the clumps.
const WOOD = 100

export type Allocate = (usage: number, record: ArrayBufferView | number) => GPUBuffer
// What one stands on there when coming from this height, infinite where there is nothing.
export type Ground = (x: number, z: number, y: number) => number
export type Programs = {
	readonly cast: GPURenderPipeline
	readonly ink: GPURenderPipeline
	readonly leaves: GPURenderPipeline
	readonly shade: GPURenderPipeline
	readonly solid: GPURenderPipeline
}
export type Picture = {readonly group: GPUBindGroup; readonly pass: Brush}

// Each instance number contains the plant and one face, tuft or leaf of its species.
class Batch {
	readonly buffer: GPUBuffer
	private readonly ids: Uint32Array<ArrayBuffer>
	count = 0
	private sent = 0
	private changed = false
	constructor(make: Allocate, limit: number) {
		this.ids = new Uint32Array(limit)
		this.buffer = make(GPUBufferUsage.VERTEX, this.ids.byteLength)
	}
	add(first: number, size: number) {
		forRange(0, smaller(size, this.ids.length - this.count), j => {
			if (this.ids[this.count] !== first + j) {
				this.changed = true
				this.ids[this.count] = first + j
			}
			this.count = Number.increment(this.count)
		})
	}
	draw(queue: GPUQueue, pass: Brush, pipeline: GPURenderPipeline) {
		if (this.changed || this.sent < this.count) {
			queue.writeBuffer(this.buffer, 0, this.ids, 0, this.count)
			this.sent = this.count
			this.changed = false
		}
		pass.setPipeline(pipeline)
		pass.setVertexBuffer(0, this.buffer)
	}
}

export type Laying = {
	readonly anchor: Anchor
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly eye: Vec3
	readonly lens: number
	readonly sees: BallTest
}

function holds(areas: Laying['areas'], section: string) {
	if (section !== 'upper') return MutableHashMap.has(areas, section)
	return MutableHashMap.has(areas, 'm394') || MutableHashMap.has(areas, 'm484')
}

export class Trees {
	// All plants as they were written, and the stretch that each belongs to.
	private readonly record: Float64Array
	private readonly sections: readonly string[]
	private readonly count: number
	// Metres from the eye, whether its stretch is here, and the plants from the nearest on.
	private readonly away: Float32Array<ArrayBuffer>
	private readonly order: Uint32Array<ArrayBuffer>
	private near = 0
	private readonly leaf: Batch
	private readonly wood: Batch
	private readonly core: Batch
	private readonly shadeLeaf: Batch
	private readonly shadeWood: Batch
	private readonly cast: Batch
	private readonly heights: Float32Array<ArrayBuffer>
	private readonly rows: Float32Array<ArrayBuffer>
	private readonly queue: GPUQueue
	private readonly table: GPUBuffer
	private readonly ground: Ground
	private readonly points: GPUBuffer
	private readonly fold: GPUBuffer
	private readonly group: GPUBindGroup
	private readonly programs: Programs
	private sun: Vec3 = [0, 0, 0]
	private due = 0
	private bent = 0
	private close = 0
	private far = 0
	private anchor: Anchor = [Infinity, 0, 0, 0, 0, 0]
	constructor(options: {
		readonly device: GPUDevice
		readonly ground: Ground
		readonly layout: GPUBindGroupLayout
		readonly make: Allocate
		readonly programs: Programs
		readonly record: ArrayBuffer
	}) {
		const make = options.make

		const source = new Parcel(options.record)
		const sections = source.names()
		this.record = source.doubles()
		this.sections = sections
		this.count = sections.length
		this.due = this.count
		this.away = new Float32Array(this.count)
		this.order = Uint32Array.from({length: this.count}, (_, i) => i)
		this.programs = options.programs
		this.queue = options.device.queue
		this.ground = options.ground
		this.leaf = new Batch(make, 65_536)
		this.wood = new Batch(make, 32_768)
		this.core = new Batch(make, 4096)
		this.shadeLeaf = new Batch(make, 32_768)
		this.shadeWood = new Batch(make, 8192)
		this.cast = new Batch(make, this.count)
		this.rows = new Float32Array(this.count * ROW)
		this.heights = new Float32Array(this.count * 25)
		this.table = make(GPUBufferUsage.STORAGE, this.rows.byteLength)
		this.points = make(GPUBufferUsage.STORAGE, this.heights.byteLength)
		const parts = Array.map([32, 12, 12, 8], width => make(GPUBufferUsage.STORAGE, source.floatsByColumn(width)))
		this.group = options.device.createBindGroup({
			entries: Array.map([this.table, ...parts, this.points], (buffer, i) => ({binding: 9 + i, resource: {buffer}})),
			layout: options.layout
		})
		forRange(0, this.count, i => this.root(i))
		// A bent leaf in four triangles, then the plain one in two that stands for it far off and in the shadows.
		this.fold = make(GPUBufferUsage.INDEX, new Uint16Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 1, 3, 0, 3, 4]))
	}
	private of(i: number, field: number) {
		return f64(this.record, i * WIDTH + field)
	}
	// What never changes of a plant's row.
	private root(i: number) {
		const at = i * ROW
		const from = i * WIDTH
		for (const j of [0, 1, 2, 3]) this.rows[at + j] = f64(this.record, from + j)
		this.rows[at + 4] = Math.cos(this.of(i, AT.turn))
		this.rows[at + 5] = Math.sin(this.of(i, AT.turn))
		this.rows[at + 9] = i % 97
		this.rows[at + 11] = this.of(i, AT.kind)
		for (const j of [0, 1, 2, 3]) this.rows[at + 12 + j] = f64(this.record, from + AT.shape + j)
		this.rows[at + SHADE] = Math.ceil(this.of(i, AT.leaves) * smaller(0.36, this.of(i, AT.scale) * 0.5))
		this.rows[at + 19] = this.of(i, AT.slope)
	}
	// How many leaves it shows from here, and how large.
	private lay(i: number, anchor: Anchor, lens: number) {
		const at = i * ROW
		const scale = this.of(i, AT.scale)
		const big = this.of(i, AT.big)
		const blade = this.of(i, AT.blade) < 0.1
		const leaves = this.of(i, AT.leaves)
		const u = (larger(0, f32(this.away, i) / scale - big * 0.5) * lens * 1.77) / larger(big, 1.45)
		const keep = clamp((12 / larger(u, 0.01)) ** 2, 0.01, 1)
		const count = smaller(leaves, Math.ceil(leaves * keep ** (blade ? 0.45 : 0.8)))
		const grow = blade ? 1 : keep ** -0.26
		this.rows[at + 6] = keep < 1 ? count : count * 1.2
		this.rows[at + 7] = grow
		this.rows[at + FAR] = clamp((-Math.log(keep) / Math.log(100) - 0.12) / 0.8, 0, 1)
		this.rows[at + MAP] = 1 - clamp((Math.hypot(anchor[0] - this.of(i, 0), anchor[2] - this.of(i, 2)) - 12) / 9, 0, 1)
		this.rows[at + 17] = larger(grow, 1.5)
		return count
	}
	private add(i: number, options: Laying) {
		const count = this.lay(i, options.anchor, options.lens)
		const id = i * 1_048_576
		const at = i * ROW
		const scale = this.of(i, AT.scale)
		const big = this.of(i, AT.big)
		const top = this.of(i, AT.top)
		const x = this.of(i, 0) - options.eye[0]
		const y = this.of(i, 1) - options.eye[1]
		const z = this.of(i, 2) - options.eye[2]
		const far = f32(this.rows, at + FAR)
		if (
			f32(this.rows, at + MAP) < 1 &&
			this.of(i, AT.wall) === 0 &&
			options.sees(x, y, z, f32(this.rows, at + LONG) + big * scale * 1.4)
		) {
			this.cast.add(i, 1)
		}
		if (!options.sees(x, y + top * scale * 0.5, z, Math.hypot(top * 0.5, big * 1.15) * scale)) {
			this.away[i] = Infinity
			return
		}
		const leaf = id + this.of(i, AT.leafAt)
		this.leaf.add(leaf, count)
		if (far < 0.17) this.leaf.add(leaf + this.of(i, AT.leaves), this.of(i, AT.fly))
		if (far > 0.42) this.wood.add(id + this.of(i, AT.woodFarAt), this.of(i, AT.woodFar))
		else this.wood.add(id + this.of(i, AT.woodAt), this.of(i, AT.wood))
	}
	// Sample the five-by-five patch beneath each shadow.
	private cover(i: number, sun: Vec3) {
		const flat = larger(Math.hypot(sun[0], sun[2]), 1e-8)
		const ax = -sun[0] / flat
		const az = -sun[2] / flat
		const scale = this.of(i, AT.scale)
		const foot = this.of(i, 1)
		const r = this.of(i, AT.big) * scale * 1.3
		const long =
			this.of(i, AT.top) * scale * this.of(i, Number.increment(AT.shape)) * smaller(3.2, flat / larger(0.05, sun[1]))
		this.rows[i * ROW + LONG] = long
		forRange(0, 25, j => {
			const along = -r * 0.6 + ((long + r * 1.6) * (j % 5)) / 4
			const side = r * Number.decrement(Math.floor(j / 5) / 2)
			const y = this.ground(
				this.of(i, 0) + ax * along - az * side,
				this.of(i, 2) + az * along + ax * side,
				foot + scale
			)
			this.heights[i * 25 + j] = isFiniteNumber(y) ? larger(y, foot - scale * 4) : foot
		})
	}
	// The plants whose stretch is here, from the nearest on: last time's order is almost right.
	private rank(options: Laying) {
		this.near = 0
		forRange(0, this.count, i => {
			const scale = this.of(i, AT.scale)
			const here = holds(options.areas, this.sections[i] ?? '')
			this.away[i] = here
				? Math.hypot(
						options.eye[0] - this.of(i, 0),
						options.eye[1] - this.of(i, 1) - this.of(i, AT.mid) * scale,
						options.eye[2] - this.of(i, 2)
					)
				: Infinity
			if (here) this.near = Number.increment(this.near)
		})
		forRange(1, this.count, i => {
			const plant = u32(this.order, i)
			const d = f32(this.away, plant)
			const slot = {at: i}
			while (slot.at > 0 && f32(this.away, u32(this.order, Number.decrement(slot.at))) > d) {
				this.order[slot.at] = u32(this.order, Number.decrement(slot.at))
				slot.at = Number.decrement(slot.at)
			}
			this.order[slot.at] = plant
		})
	}
	// Follows the sun, a few plants in each picture. The rest keep the shadow they have until their turn.
	tend(sun: Vec3) {
		if (this.due === this.count && apart(sun, this.sun) > 0.02) {
			this.sun = sun
			this.due = 0
		}
		const end = smaller(this.count, this.due + (this.anchor[0] === Infinity ? this.count : TENDED))
		forRange(this.due, end, i => {
			if (this.of(i, AT.wall) !== 0) return
			this.cover(i, this.sun)
			this.queue.writeBuffer(this.points, i * 100, this.heights, i * 25, 25)
			this.queue.writeBuffer(this.table, (i * ROW + LONG) * 4, this.rows, i * ROW + LONG, 1)
		})
		this.due = end
	}
	// Whether the map of the sun's shadows is another than the plants were listed for.
	stale(anchor: Anchor) {
		return anchor !== this.anchor
	}
	// Lists what this eye may see until the strokes are listed anew.
	plan(options: Laying) {
		this.cast.count = 0
		this.leaf.count = 0
		this.wood.count = 0
		this.core.count = 0
		this.anchor = options.anchor
		this.rank(options)
		if (this.near === 0) return
		this.bent = 0
		forRange(0, this.near, n => {
			const i = u32(this.order, n)
			const isBent = f32(this.away, i) < PLAIN
			this.add(i, options)
			if (isBent) this.bent = this.leaf.count
		})
		this.queue.writeBuffer(this.table, 0, this.rows)
		this.cores({distant: false})
		this.close = this.core.count
		this.cores({distant: true})
		this.far = this.core.count - this.close
	}
	private cores(options: {readonly distant: boolean}) {
		forRange(0, this.near, n => {
			const i = u32(this.order, n)
			if (f32(this.away, i) < Infinity && f32(this.rows, i * ROW + FAR) > 0.62 === options.distant) {
				this.core.add(i * 1_048_576 + this.of(i, AT.clumpAt) + (options.distant ? 524_288 : 0), this.of(i, AT.clumps))
			}
		})
	}
	private bind(pass: Brush, group: GPUBindGroup) {
		pass.setBindGroup(0, group)
		pass.setBindGroup(1, this.group)
	}
	// The new map is centred ahead of the published one used to fade the ground patch.
	shade(options: Picture & {readonly centre: Anchor}) {
		this.shadeLeaf.count = 0
		this.shadeWood.count = 0
		forRange(0, this.near, n => {
			const i = u32(this.order, n)
			if (Math.hypot(options.centre[0] - this.of(i, 0), options.centre[2] - this.of(i, 2)) >= SUNNY) return
			this.shadeLeaf.add(i * 1_048_576 + this.of(i, AT.leafAt), f32(this.rows, i * ROW + SHADE))
			this.shadeWood.add(i * 1_048_576 + this.of(i, AT.woodFarAt), this.of(i, AT.woodFar))
		})
		if (this.shadeLeaf.count === 0) return
		this.bind(options.pass, options.group)
		this.shadeLeaf.draw(this.queue, options.pass, this.programs.shade)
		options.pass.setIndexBuffer(this.fold, 'uint16')
		options.pass.drawIndexed(6, this.shadeLeaf.count, 12)
		this.shadeWood.draw(this.queue, options.pass, this.programs.shade)
		options.pass.draw(3, this.shadeWood.count, WOOD)
	}
	draw(options: Picture) {
		if (this.leaf.count === 0 && this.wood.count === 0 && this.core.count === 0) return
		this.bind(options.pass, options.group)
		this.leaf.draw(this.queue, options.pass, this.programs.leaves)
		options.pass.setIndexBuffer(this.fold, 'uint16')
		if (this.bent > 0) options.pass.drawIndexed(12, this.bent)
		if (this.leaf.count > this.bent) options.pass.drawIndexed(6, this.leaf.count - this.bent, 12, 0, this.bent)
		this.wood.draw(this.queue, options.pass, this.programs.solid)
		options.pass.draw(3, this.wood.count, WOOD)
		options.pass.setPipeline(this.programs.ink)
		options.pass.draw(3, this.wood.count)
		this.core.draw(this.queue, options.pass, this.programs.solid)
		if (this.close > 0) options.pass.draw(60, this.close)
		if (this.far > 0) options.pass.draw(24, this.far, 0, this.close)
	}
	shadows(options: Picture) {
		if (this.cast.count === 0) return
		this.bind(options.pass, options.group)
		this.cast.draw(this.queue, options.pass, this.programs.cast)
		options.pass.draw(96, this.cast.count)
	}
}
