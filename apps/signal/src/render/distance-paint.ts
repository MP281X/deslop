// Whatever stands beyond the painted distance: land, trees and blocks, seen from one of its standing points.
import {Array, MutableHashMap, Number, Option, Predicate} from 'effect'

import type {FarSight} from './distance.ts'
import {bindCorners} from './streams.ts'
import type {ResidentSlot} from './streams.ts'

import {atNum, forRange} from '#rules/math.ts'

// The pattern of a wall is not a thing of its own.
const PATTERN_MESH = 23

export type DistancePaint = {
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly charts: GPUBindGroup
	readonly pipes: {
		readonly block: GPURenderPipeline
		readonly land: GPURenderPipeline
		readonly leaf: GPURenderPipeline
	}
	readonly shapes: readonly {readonly i: GPUBuffer; readonly n: number; readonly v: GPUBuffer}[]
}

function drawLayer(
	paint: DistancePaint,
	pass: GPURenderPassEncoder,
	layer: ResidentSlot['layers'][number],
	draws: ResidentSlot['layers'][number]['draws']
) {
	if (Array.isReadonlyArrayEmpty(draws)) return
	pass.setPipeline(layer.kind === 'land' ? paint.pipes.land : paint.pipes.leaf)
	if (layer.kind === 'land') pass.setBindGroup(2, paint.charts)
	bindCorners(pass, layer)
	for (const q of draws) {
		if (layer.kind === 'leaf') pass.draw(18, q.count, 200, q.first)
		else if (Option.isSome(layer.index)) pass.drawIndexed(q.count, 1, q.first)
		else pass.draw(q.count, 1, q.first)
	}
}

export function paintDistance(paint: DistancePaint, pass: GPURenderPassEncoder, group: GPUBindGroup, sees: FarSight) {
	pass.setBindGroup(0, group)
	for (const area of MutableHashMap.values(paint.areas)) {
		pass.setBindGroup(1, area.land)
		for (const layer of Array.filter(area.layers, one => one.kind === 'land' || one.kind === 'leaf')) {
			drawLayer(
				paint,
				pass,
				layer,
				Array.filter(
					layer.draws,
					q =>
						q.count > 0 &&
						!Option.exists(
							q.c,
							c => !sees(c[0] + area.origin[0], c[1] + area.origin[1], c[2] + area.origin[2], Number.increment(q.r))
						)
				)
			)
		}
		Option.map(area.block, block => {
			Option.map(block.bind, bind => {
				pass.setPipeline(paint.pipes.block)
				pass.setBindGroup(1, bind)
				pass.setBindGroup(2, paint.charts)
				forRange(0, block.runs.length / 8, index => {
					const i = index * 8
					const mesh = atNum(block.runs, i + 4)
					const shape = paint.shapes[mesh]
					const count = atNum(block.runs, i + 6)
					if (count === 0 || mesh === PATTERN_MESH || Predicate.isUndefined(shape)) return
					const [x, y, z, radius] = block.centres.subarray(i, i + 4)
					if (
						!sees(
							(x ?? 0) + area.origin[0],
							(y ?? 0) + area.origin[1],
							(z ?? 0) + area.origin[2],
							Number.increment(radius ?? 0)
						)
					) {
						return
					}
					pass.setVertexBuffer(0, shape.v)
					pass.setIndexBuffer(shape.i, 'uint16')
					pass.drawIndexed(shape.n, count, 0, 0, atNum(block.runs, i + 5))
				})
			})
		})
	}
}
