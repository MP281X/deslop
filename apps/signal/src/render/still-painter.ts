// Draws the hand's own strokes on what stands still: each square as many as reach the eye.
import {MutableHashMap, MutableRef, Number, Option} from 'effect'

import type {ResidentInk, ResidentSlot, StreamStats} from './streams.ts'

import {atNum} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

type StillLayer = {
	// Corners of one stroke, and the number of the first.
	readonly corners: number
	readonly first: number
	readonly of: keyof ResidentInk
	readonly triangles: number
}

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

export class StillPainter {
	private readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	private readonly charts: GPUBindGroup
	private readonly pipes: StillPipes
	private readonly stats: StreamStats

	constructor(
		areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
		charts: GPUBindGroup,
		pipes: StillPipes,
		stats: StreamStats
	) {
		this.areas = areas
		this.charts = charts
		this.pipes = pipes
		this.stats = stats
	}

	// The stones of a mosaic lie under all that is drawn after them.
	stones(view: StillView) {
		view.pass.setBindGroup(2, this.charts)
		this.draw(view, this.pipes.stones, {corners: 36, first: 0, of: 'stones', triangles: 34})
	}

	// The shade between the stones, and the wash at the foot of walls.
	wash(view: StillView) {
		view.pass.setBindGroup(2, this.charts)
		this.draw(view, this.pipes.bed, {corners: 18, first: 36, of: 'stones', triangles: 16})
		this.draw(view, this.pipes.wash, {corners: 4, first: 0, of: 'wash', triangles: 2})
	}

	lines(view: StillView) {
		this.draw(view, this.pipes.lines, {corners: 18, first: 0, of: 'lines', triangles: 16})
		this.draw(view, this.pipes.tufts, {corners: 168, first: 0, of: 'tufts', triangles: 56})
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
					for (const part of strokes.parts) {
						const x = part.centre[0] + area.origin[0] - view.eye[0]
						const y = part.centre[1] + area.origin[1] - view.eye[1]
						const z = part.centre[2] + area.origin[2] - view.eye[2]
						const far = Math.hypot(x, y, z) - part.radius
						if (far <= atNum(part.reach, 0) && view.sees(x, y, z, part.radius)) {
							const count = countWithin(part.reach, far)
							// Far strokes are straight.
							const isPlain = layer.of === 'lines' && far > 16
							view.pass.draw(isPlain ? 8 : layer.corners, count, isPlain ? 100 : layer.first, part.first)
							this.stats.drew(1, (isPlain ? 6 : layer.triangles) * count)
						}
					}
				})
			})
		}
	}
}
