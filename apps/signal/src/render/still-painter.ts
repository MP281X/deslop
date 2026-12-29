// Draws the hand's own strokes on what stands still: each square as many as reach the eye, or can before the lists are
// made anew. The shaders leave out the rest.
import {Array, MutableHashMap, Number, Option} from 'effect'

import type {Lists, Reach} from './lists.ts'
import type {Mask} from './mask.ts'
import type {ResidentSlot} from './streams.ts'
import {Mark} from './stroke-rows.ts'
import type {StillRows, StillPart} from './stroke-rows.ts'
import type {Brush} from './tape.ts'

import {exactHypot} from '#rules/exact.ts'
import {f32, forRange, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The number in a row that says how many corners a stone has, and the one with the marks of a stroke.
const SEVEN = 7
const FLAGS = 14

// Corners of one stroke, and the number of the first.
type Stroke = {readonly corners: number; readonly first: number}

const ANY = {from: -Infinity, marks: -1, to: Infinity}
// Which squares are drawn how: from and to so many metres away, and only strokes with these marks. The tuft shader makes
// twelve blades at a joint and the last six scattered leaves at a drift; the empty ones on either side are left out. Far
// off it lets fewer blades grow, each of them broader, so no more corners are sent than those that still stand. The
// earth under the stones is one plain fan, whose corners the stone shader keeps behind those of the stones.
const STROKES = {
	bed: [
		{...ANY, corners: 18, first: 36, to: 10.5},
		{...ANY, corners: 6, first: 112, from: 10.5}
	],
	lines: [
		{...ANY, corners: 18, first: 0, to: 11},
		{...ANY, corners: 8, first: 100, from: 11}
	],
	tufts: [
		{...ANY, corners: 168, first: 0, marks: 0, to: 24},
		{...ANY, corners: 84, first: 0, from: 24, marks: 0, to: 50},
		{...ANY, corners: 48, first: 0, from: 50, marks: 0},
		{...ANY, corners: 36, first: 132, from: 24, marks: 0, to: 60},
		{...ANY, corners: 72, first: 0, marks: Mark.Sprout, to: 24},
		{...ANY, corners: 48, first: 0, from: 24, marks: Mark.Sprout, to: 50},
		{...ANY, corners: 24, first: 0, from: 50, marks: Mark.Sprout},
		{...ANY, corners: 36, first: 132, marks: Mark.Drift}
	],
	wash: [{...ANY, corners: 4, first: 0}]
} as const

export type StillPipes = {
	readonly bed: GPURenderPipeline
	readonly lines: GPURenderPipeline
	readonly stones: GPURenderPipeline
	readonly tufts: GPURenderPipeline
	readonly wash: GPURenderPipeline
}

type StillLayer = keyof StillPipes

export type StillView = {readonly group: GPUBindGroup; readonly pass: Brush}

// Copy words, not floats: colours and normals occupy the bits of a
// possible NaN. Only the rows that can leave a mark cross to the device.
class Page {
	readonly rows: Float32Array
	readonly words: Uint32Array
	private readonly balls: Float32Array
	private readonly mask: Mask
	private readonly of: StillLayer
	// Nothing solid stands before the square being read.
	private open = false
	private readonly reach: Reach
	private readonly signs: Int8Array
	private readonly x: number
	private readonly y: number
	private readonly z: number

	constructor(still: StillRows, of: StillLayer, origin: Vec3, lists: Lists) {
		this.mask = lists.mask
		this.reach = lists.strokes
		this.rows = still.rows
		this.words = new Uint32Array(still.rows.buffer, still.rows.byteOffset, still.rows.length)
		this.signs = new Int8Array(still.rows.buffer, still.rows.byteOffset, still.rows.byteLength)
		this.balls = still.balls
		this.x = origin[0] - this.reach.eye[0]
		this.y = origin[1] - this.reach.eye[1]
		this.z = origin[2] - this.reach.eye[2]
		this.of = of
	}

	// How near it can come, or Infinity for what cannot be seen.
	distance(part: StillPart) {
		const x = part.centre[0] + this.x
		const y = part.centre[1] + this.y
		const z = part.centre[2] + this.z
		const d = exactHypot(x, y, z) - part.radius - this.reach.travel
		return d > f32(part.reach, 0) || !this.reach.sees(x, y, z, part.radius) || this.mask.behind(x, y, z, part.radius)
			? Infinity
			: d
	}

	enter(part: StillPart) {
		this.open = this.mask.clear(part.centre[0] + this.x, part.centre[1] + this.y, part.centre[2] + this.z, part.radius)
	}

	private back(at: number, x: number, y: number, z: number) {
		return (
			(this.signs[at] ?? 0) * x + (this.signs[Number.increment(at)] ?? 0) * y + (this.signs[at + 2] ?? 0) * z >
			127 * this.reach.travel
		)
	}

	// Whether both its walls, or the ground it is brushed on, turn from the eye.
	private away(row: number, x: number, y: number, z: number) {
		const one = row * 64 + 32
		if (this.of === 'wash') return this.back(one + 4, x, y, z)
		if (this.of === 'tufts' || !this.back(one, x, y, z)) return false
		const flags = f32(this.rows, row * 16 + FLAGS)
		return (
			Math.floor(flags / Mark.Twin) % 2 === 0 &&
			(Math.floor(flags / Mark.Flat) % 2 !== 0 || this.back(one + 4, x, y, z))
		)
	}

	visible(row: number, reach: number) {
		const x = f32(this.balls, row * 4) + this.x
		const y = f32(this.balls, Number.increment(row * 4)) + this.y
		const z = f32(this.balls, row * 4 + 2) + this.z
		const square = x * x + y * y + z * z
		if (square > (reach + this.reach.travel) ** 2 || this.away(row, x, y, z)) return false
		const r = f32(this.balls, row * 4 + 3) + (this.of === 'lines' ? 0.015 * Math.sqrt(square) : 0)
		return this.reach.sees(x, y, z, r) && (this.open || !this.mask.behind(x, y, z, r))
	}
}

export class StillPainter {
	private readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	private readonly buffer: GPUBuffer
	private readonly charts: GPUBindGroup
	private readonly distances = new Float32Array(8192)
	private readonly lists: Lists
	private readonly pens = new Uint32Array(16 * 65_536)
	private readonly pipes: StillPipes
	private used = 0

	constructor(
		make: (usage: number, bytes: number) => GPUBuffer,
		lists: Lists,
		areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
		charts: GPUBindGroup,
		pipes: StillPipes
	) {
		this.buffer = make(GPUBufferUsage.VERTEX, this.pens.byteLength)
		this.lists = lists
		this.areas = areas
		this.charts = charts
		this.pipes = pipes
	}

	// The stones of a mosaic lie under all that is drawn after them.
	stones(view: StillView) {
		view.pass.setBindGroup(2, this.charts)
		this.draw(view, 'stones')
	}

	// The shade between the stones, and the wash at the foot of walls.
	wash(view: StillView) {
		view.pass.setBindGroup(2, this.charts)
		this.draw(view, 'bed')
		this.draw(view, 'wash')
	}

	lines(view: StillView) {
		this.draw(view, 'lines')
		this.draw(view, 'tufts')
	}

	private copy(words: Uint32Array, row: number) {
		const from = row * 16
		const to = this.used * 16
		const at = {k: 0}
		while (at.k < 16) {
			const dst = to + at.k
			const src = from + at.k
			this.pens[dst] = u32(words, src)
			this.pens[Number.increment(dst)] = u32(words, Number.increment(src))
			this.pens[dst + 2] = u32(words, src + 2)
			this.pens[dst + 3] = u32(words, src + 3)
			at.k += 4
		}
		this.used += 1
	}

	// Whole squares: drawing a stone beside the picture costs less than asking for each. At 10.5 m the extra corners lie
	// exactly on the four remaining sides, so only near squares are drawn by how many corners their stones have.
	private paving(pass: Brush, page: Page, parts: readonly StillPart[]) {
		const start = this.used
		Array.forEach(parts, (part, i) => {
			if (Number.between(f32(this.distances, i), {maximum: 1e9, minimum: 10.5})) {
				this.bulk(page, part.first, part.reach.length)
			}
		})
		this.finish(pass, {corners: 12, first: 100}, start)
		forRange(3, 9, corners => {
			const near = this.used
			Array.forEach(parts, (part, i) => {
				if (f32(this.distances, i) >= 10.5) return
				const run = {end: part.first, start: part.first}
				const end = part.first + part.reach.length
				while (run.start < end && f32(page.rows, run.start * 16 + SEVEN) < corners) run.start += 1
				run.end = run.start
				while (run.end < end && f32(page.rows, run.end * 16 + SEVEN) === corners) run.end += 1
				if (run.end > run.start) this.bulk(page, run.start, run.end - run.start)
			})
			// The shader draws the same fan a second time for the shadow between them.
			this.finish(pass, {corners: 6 * (corners - 2), first: 100 * Number.decrement(corners)}, near)
		})
	}

	private bulk(page: Page, first: number, count: number) {
		this.pens.set(page.words.subarray(first * 16, (first + count) * 16), this.used * 16)
		this.used += count
	}

	private finish(pass: Brush, stroke: Stroke, start: number) {
		if (this.used > start) pass.draw(stroke.corners, this.used - start, stroke.first, start)
	}

	// What is seen from farthest lies first in a square.
	private gather(page: Page, part: StillPart, d: number, marks: number) {
		page.enter(part)
		const at = {j: 0}
		while (at.j < part.reach.length && f32(part.reach, at.j) >= d) {
			const row = part.first + at.j
			if ((marks < 0 || f32(page.rows, row * 16 + FLAGS) === marks) && page.visible(row, f32(part.reach, at.j))) {
				this.copy(page.words, row)
			}
			at.j += 1
		}
	}

	private paint(pass: Brush, page: Page, parts: readonly StillPart[], of: StillLayer) {
		Array.forEach(parts, (part, i) => {
			this.distances[i] = page.distance(part)
		})
		if (of === 'stones') {
			this.paving(pass, page, parts)
			return
		}
		for (const stroke of STROKES[of]) {
			const start = this.used
			Array.forEach(parts, (part, i) => {
				const d = f32(this.distances, i)
				if (d < stroke.from || d >= stroke.to) return
				if (of === 'bed') this.bulk(page, part.first, part.reach.length)
				else this.gather(page, part, d, stroke.marks)
			})
			this.finish(pass, stroke, start)
		}
	}

	private draw(view: StillView, of: StillLayer) {
		view.pass.setBindGroup(0, view.group)
		view.pass.setPipeline(this.pipes[of])
		view.pass.setVertexBuffer(0, this.buffer)
		for (const area of MutableHashMap.values(this.areas)) {
			Option.map(area.block, block => {
				Option.map(block.bind, bind => {
					view.pass.setBindGroup(1, bind)
					this.paint(view.pass, new Page(block.ink[of], of, area.origin, this.lists), block.ink[of].parts, of)
				})
			})
		}
	}

	upload(queue: GPUQueue) {
		if (this.used > 0) queue.writeBuffer(this.buffer, 0, this.pens, 0, this.used * 16)
		this.used = 0
	}
}
