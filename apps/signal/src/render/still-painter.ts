// Draws the hand's own strokes on what stands still: each square as many as reach the eye.
import {Array, MutableHashMap, Number, Option, Predicate} from 'effect'

import type {Mask} from './mask.ts'
import type {ResidentSlot, StreamStats} from './streams.ts'
import {Mark} from './stroke-rows.ts'
import type {StillRows, StillPart} from './stroke-rows.ts'

import {atNum, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

type Stroke = {
	// Corners of one stroke, and the number of the first.
	readonly corners: number
	readonly first: number
	readonly triangles: number
}

type StillLayer = {readonly far: Stroke; readonly near: Stroke; readonly of: keyof StillPipes}

export type StillPipes = {
	readonly bed: GPURenderPipeline
	readonly lines: GPURenderPipeline
	readonly stones: GPURenderPipeline
	readonly tufts: GPURenderPipeline
	readonly wash: GPURenderPipeline
}

export type StillView = {
	readonly eye: Vec3
	readonly group: GPUBindGroup
	readonly pass: GPURenderPassEncoder
	// Whether a ball, from the eye, is in the picture.
	readonly sees: (x: number, y: number, z: number, radius: number) => boolean
}

// Copy words, not floats: colours and normals occupy the bits of a
// possible NaN. Only the rows that can leave a mark cross to the device.
class Page {
	readonly words: Uint32Array
	readonly signs: Int8Array
	readonly rows: Float32Array
	readonly layer: StillLayer
	readonly offset: Vec3
	private readonly mask: Mask
	readonly view: StillView
	constructor(rows: Float32Array, layer: StillLayer, view: StillView, origin: Vec3, mask: Mask) {
		this.rows = rows
		this.words = new Uint32Array(rows.buffer, rows.byteOffset, rows.length)
		this.signs = new Int8Array(rows.buffer, rows.byteOffset, rows.byteLength)
		this.view = view
		this.offset = [origin[0] - view.eye[0], origin[1] - view.eye[1], origin[2] - view.eye[2]]
		this.layer = layer
		this.mask = mask
	}
	distance(part: StillPart) {
		const x = part.centre[0] + this.offset[0]
		const y = part.centre[1] + this.offset[1]
		const z = part.centre[2] + this.offset[2]
		return this.view.sees(x, y, z, part.radius) && !this.mask.behind(x, y, z, part.radius)
			? Math.hypot(x, y, z) - part.radius
			: Infinity
	}
	// At 10.5 m the extra corners lie exactly on the four remaining sides.
	paving(i: number) {
		const x = atNum(this.rows, i) + this.offset[0]
		const y = atNum(this.rows, Number.increment(i)) + this.offset[1]
		const z = atNum(this.rows, i + 2) + this.offset[2]
		return x * x + y * y + z * z >= 10.5 ** 2 ? 0 : atNum(this.rows, i + 7) - 2
	}
	private stone(i: number) {
		const wash = this.layer.of === 'bed'
		if (atNum(this.rows, i + 6) > 2.5 !== wash || atNum(this.rows, i + 7) < 3) return false
		const x = atNum(this.rows, i) + this.offset[0]
		const y = atNum(this.rows, Number.increment(i)) + this.offset[1]
		const z = atNum(this.rows, i + 2) + this.offset[2]
		return this.view.sees(x, y, z, wash ? 0.64 : 0.38) && x * x + y * y + z * z <= atNum(this.rows, i + 12) ** 2 + 0.01
	}
	private away(i: number, dx: number, dy: number, dz: number) {
		const j = i * 4 + 32
		const back = (at: number) =>
			atNum(this.signs, at) * dx + atNum(this.signs, Number.increment(at)) * dy + atNum(this.signs, at + 2) * dz <
			-0.025
		if (this.layer.of === 'wash') return back(j + 4)
		if (this.layer.of !== 'lines') return false
		const flags = atNum(this.rows, i + 14)
		return (
			Math.floor(flags / Mark.Twin) % 2 === 0 && back(j) && (Math.floor(flags / Mark.Flat) % 2 !== 0 || back(j + 4))
		)
	}
	private margin(i: number, d2: number) {
		if (this.layer.of === 'lines') return 0.28 + 0.015 * Math.sqrt(d2)
		return this.layer.of === 'wash' ? 2 * atNum(this.rows, i + 12) : 1.2
	}
	visible(i: number) {
		if (this.layer.of === 'stones' || this.layer.of === 'bed') return this.stone(i)
		const dx = this.offset[0] + (atNum(this.rows, i) + atNum(this.rows, i + 4)) * 0.5
		const dy = this.offset[1] + (atNum(this.rows, Number.increment(i)) + atNum(this.rows, i + 5)) * 0.5
		const dz = this.offset[2] + (atNum(this.rows, i + 2) + atNum(this.rows, i + 6)) * 0.5
		const d2 = dx * dx + dy * dy + dz * dz
		if (d2 > atNum(this.rows, i + 13) ** 2 + 0.02 || this.away(i, -dx, -dy, -dz)) return false
		const a = atNum(this.rows, i) - atNum(this.rows, i + 4)
		const b = atNum(this.rows, Number.increment(i)) - atNum(this.rows, i + 5)
		const c = atNum(this.rows, i + 2) - atNum(this.rows, i + 6)
		const r = 0.5 * Math.hypot(a, b, c) + this.margin(i, d2)
		return this.view.sees(dx, dy, dz, r) && !this.mask.behind(dx, dy, dz, r)
	}
}
function fanSize(layer: StillLayer, i: number) {
	if (layer.of !== 'tufts') return {first: 100 * Number.increment(i), triangles: i === 0 ? 4 : i * 2}
	// The tuft shader emits twelve blades at a joint and the last six
	// scattered leaves at a drift. Skip the empty triangles on either side.
	if (i === 1) return {first: 0, triangles: 24}
	return i === 2 ? {first: 132, triangles: 12} : {first: 0, triangles: 56}
}

export class StillPainter {
	private readonly mask: Mask
	private readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	private readonly charts: GPUBindGroup
	private readonly pipes: StillPipes
	private readonly stats: StreamStats

	// Group stones by the number of triangles actually in their fan. The
	// shader draws the same fan a second time for the shadow between them.
	private readonly fans = Array.makeBy(7, () => Array.empty<number>())
	private used = 0
	private readonly pens = new Uint32Array(16 * 65_536)
	private readonly buffer: GPUBuffer
	constructor(
		make: (usage: number, bytes: number) => GPUBuffer,
		mask: Mask,
		areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
		charts: GPUBindGroup,
		pipes: StillPipes,
		stats: StreamStats
	) {
		this.buffer = make(GPUBufferUsage.VERTEX, this.pens.byteLength)
		this.mask = mask
		this.areas = areas
		this.charts = charts
		this.pipes = pipes
		this.stats = stats
	}

	// The stones of a mosaic lie under all that is drawn after them.
	stones(view: StillView) {
		view.pass.setBindGroup(2, this.charts)
		this.draw(view, this.pipes.stones, {
			far: {corners: 12, first: 100, triangles: 4},
			near: {corners: 36, first: 0, triangles: 12},
			of: 'stones'
		})
	}

	// The shade between the stones, and the wash at the foot of walls.
	wash(view: StillView) {
		view.pass.setBindGroup(2, this.charts)
		this.draw(view, this.pipes.bed, {
			far: {corners: 6, first: 112, triangles: 2},
			near: {corners: 18, first: 36, triangles: 6},
			of: 'bed'
		})
		const wash = {corners: 4, first: 0, triangles: 2}
		this.draw(view, this.pipes.wash, {far: wash, near: wash, of: 'wash'})
	}

	lines(view: StillView) {
		this.draw(view, this.pipes.lines, {
			far: {corners: 8, first: 100, triangles: 6},
			near: {corners: 18, first: 0, triangles: 16},
			of: 'lines'
		})
		const tufts = {corners: 168, first: 0, triangles: 56}
		this.draw(view, this.pipes.tufts, {far: tufts, near: tufts, of: 'tufts'})
	}

	private copy(page: Page, word: number) {
		const start = this.used * 16
		forRange(0, 16, k => {
			this.pens[start + k] = atNum(page.words, word + k)
		})
		this.used = Number.increment(this.used)
	}
	private gatherFans(page: Page, parts: readonly StillPart[]) {
		for (const fan of this.fans) fan.length = 0
		for (const part of parts) {
			if (page.distance(part) <= atNum(part.reach, 0)) {
				forRange(0, part.reach.length, j => {
					const word = (part.first + j) * 16
					if (page.visible(word)) {
						const fan = this.fans[page.layer.of === 'tufts' ? atNum(page.rows, word + 14) / 32 : page.paving(word)]
						if (Predicate.isNotUndefined(fan)) fan[fan.length] = word
					}
				})
			}
		}
	}
	private paving(page: Page, parts: readonly StillPart[]) {
		this.gatherFans(page, parts)
		Array.forEach(this.fans, (fan, i) => {
			if (Array.isArrayEmpty(fan)) return
			const start = this.used
			for (const word of fan) this.copy(page, word)
			const size = fanSize(page.layer, i)
			page.view.pass.draw(3 * size.triangles, fan.length, size.first, start)
			this.stats.drew(1, size.triangles * fan.length)
		})
	}
	private gather(page: Page, parts: readonly StillPart[], stroke: Stroke) {
		for (const part of parts) {
			const d = page.distance(part)
			if (d <= atNum(part.reach, 0) && (d > 11 ? page.layer.far : page.layer.near) === stroke) {
				forRange(0, part.reach.length, j => {
					const word = (part.first + j) * 16
					if (atNum(part.reach, j) >= d && page.visible(word)) {
						this.copy(page, word)
					}
				})
			}
		}
	}
	private paint(view: StillView, layer: StillLayer, rows: StillRows, origin: Vec3) {
		const page = new Page(rows.rows, layer, view, origin, this.mask)
		if (layer.of === 'stones' || layer.of === 'tufts') {
			this.paving(page, rows.parts)
			return
		}
		for (const stroke of layer.far === layer.near ? [layer.near] : [layer.near, layer.far]) {
			const start = this.used
			this.gather(page, rows.parts, stroke)
			const count = this.used - start
			if (count > 0) {
				view.pass.draw(stroke.corners, count, stroke.first, start)
				this.stats.drew(1, stroke.triangles * count)
			}
		}
	}
	private draw(view: StillView, pipe: GPURenderPipeline, layer: StillLayer) {
		view.pass.setBindGroup(0, view.group)
		view.pass.setPipeline(pipe)
		view.pass.setVertexBuffer(0, this.buffer)
		for (const area of MutableHashMap.values(this.areas)) {
			Option.map(area.block, block => {
				Option.map(block.bind, bind => {
					view.pass.setBindGroup(1, bind)
					this.paint(view, layer, block.ink[layer.of === 'bed' ? 'stones' : layer.of], area.origin)
				})
			})
		}
	}
	upload(queue: GPUQueue) {
		if (this.used > 0) queue.writeBuffer(this.buffer, 0, this.pens, 0, this.used * 16)
		this.used = 0
	}
}
