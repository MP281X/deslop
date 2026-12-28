// Draws the hand's own strokes on what stands still: each square as many as reach the eye.
import {MutableHashMap, MutableRef, Number, Option} from 'effect'

import type {Mask} from './mask.ts'
import type {ResidentInk, ResidentSlot, StreamStats} from './streams.ts'
import type {StillPart} from './stroke-rows.ts'

import {atNum} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

type Stroke = {
	// Corners of one stroke, and the number of the first.
	readonly corners: number
	readonly first: number
	readonly triangles: number
}

type StillLayer = {readonly far: Stroke; readonly near: Stroke; readonly of: keyof ResidentInk}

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

// How many are seen from there; those that are seen from farthest come first.
function countWithin(reach: Float32Array, far: number) {
	const low = MutableRef.make(0)
	const high = MutableRef.make(reach.length)
	while (low.current < high.current) {
		const middle = Math.floor((low.current + high.current) / 2)
		if (atNum(reach, middle) >= far) {
			low.current = Number.increment(middle)
		} else {
			high.current = middle
		}
	}
	return low.current
}

// Adjacent runs can share a draw, including a short gap: the shader collapses
// each stroke beyond its reach. Never join runs across a buffer or pipeline change.
class Runs {
	private stroke: Stroke = {corners: 0, first: 0, triangles: 0}
	private start = 0
	private end = 0
	private readonly pass: GPURenderPassEncoder
	private readonly stats: StreamStats
	constructor(pass: GPURenderPassEncoder, stats: StreamStats) {
		this.pass = pass
		this.stats = stats
	}
	part(layer: StillLayer, part: StillPart, distance: number, section: number) {
		if (distance > atNum(part.reach, 0)) return
		const reach = layer.of === 'lines' ? 13 : 8
		if (distance > (layer.of === 'wash' ? 9 : reach)) return
		const far = distance > 11
		if (section < 2 && section !== (far ? 1 : 0)) return
		this.add(far ? layer.far : layer.near, part.first, countWithin(part.reach, distance))
	}
	private add(stroke: Stroke, first: number, count: number) {
		const gap = first - this.end
		if (stroke !== this.stroke || gap < 0 || gap * stroke.corners > 4800) {
			this.send()
			this.stroke = stroke
			this.start = first
		}
		this.end = first + count
	}
	send() {
		const count = this.end - this.start
		if (count > 0) {
			this.pass.draw(this.stroke.corners, count, this.stroke.first, this.start)
			this.stats.drew(1, this.stroke.triangles * count)
		}
	}
}
export class StillPainter {
	private readonly mask: Mask
	private readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	private readonly charts: GPUBindGroup
	private readonly pipes: StillPipes
	private readonly stats: StreamStats

	constructor(
		mask: Mask,
		areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
		charts: GPUBindGroup,
		pipes: StillPipes,
		stats: StreamStats
	) {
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
			of: 'stones'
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

	private draw(view: StillView, pipe: GPURenderPipeline, layer: StillLayer) {
		view.pass.setBindGroup(0, view.group)
		view.pass.setPipeline(pipe)
		for (const area of MutableHashMap.values(this.areas)) {
			Option.map(area.block, block => {
				const strokes = block.ink[layer.of]
				Option.zipWith(block.bind, strokes.rows, (bind, rows) => {
					view.pass.setBindGroup(1, bind)
					view.pass.setVertexBuffer(0, rows.buffer, rows.offset, rows.size)
					const runs = new Runs(view.pass, this.stats)
					const offset: Vec3 = [
						area.origin[0] - view.eye[0],
						area.origin[1] - view.eye[1],
						area.origin[2] - view.eye[2]
					]
					for (const section of layer.of === 'lines' ? [0, 1] : [2]) {
						for (const part of strokes.parts) {
							const x = part.centre[0] + offset[0]
							const y = part.centre[1] + offset[1]
							const z = part.centre[2] + offset[2]
							if (view.sees(x, y, z, part.radius) && !this.mask.behind(x, y, z, part.radius)) {
								runs.part(layer, part, Math.hypot(x, y, z) - part.radius, section)
							}
						}
					}
					runs.send()
				})
			})
		}
	}
}
