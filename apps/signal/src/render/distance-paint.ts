// Whatever stands beyond the painted distance: land, trees and blocks, seen from one of its standing points.
import {Array, MutableHashMap, Number, Option} from 'effect'

import type {Faces} from './bundle.ts'
import type {FarSight} from './distance.ts'
import type {Ranges} from './ranges.ts'
import {bindCorners} from './streams.ts'
import type {ResidentSlot} from './streams.ts'

export type DistancePaint = {
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly charts: GPUBindGroup
	readonly faces: Faces
	readonly pipes: {
		readonly block: GPURenderPipeline
		readonly land: GPURenderPipeline
		readonly leaf: GPURenderPipeline
	}
	readonly ranges: Ranges
}

function drawLayer(
	paint: DistancePaint,
	pass: GPURenderPassEncoder,
	layer: ResidentSlot['layers'][number],
	draws: ResidentSlot['layers'][number]['draws'],
	inside: FarSight
) {
	if (Array.isReadonlyArrayEmpty(draws)) return
	pass.setPipeline(layer.kind === 'land' ? paint.pipes.land : paint.pipes.leaf)
	if (layer.kind === 'land') pass.setBindGroup(2, paint.charts)
	bindCorners(pass, layer)
	const start = paint.ranges.start()
	for (const q of draws) {
		if (layer.kind === 'leaf') {
			pass.draw(18, q.count, 200, q.first)
		} else if (!paint.ranges.clip(layer, q, inside)) {
			if (Option.isSome(layer.index)) pass.drawIndexed(q.count, 1, q.first)
			else pass.draw(q.count, 1, q.first)
		}
	}
	paint.ranges.draw(pass, start)
}

export function paintDistance(paint: DistancePaint, pass: GPURenderPassEncoder, group: GPUBindGroup, sees: FarSight) {
	pass.setBindGroup(0, group)
	for (const area of MutableHashMap.values(paint.areas)) {
		pass.setBindGroup(1, area.land)
		const [ox, oy, oz] = area.origin
		for (const layer of Array.filter(area.layers, one => one.kind === 'land' || one.kind === 'leaf')) {
			drawLayer(
				paint,
				pass,
				layer,
				Array.filter(
					layer.draws,
					q =>
						q.visible &&
						q.count > 0 &&
						!Option.exists(
							q.c,
							c => !sees(c[0] + area.origin[0], c[1] + area.origin[1], c[2] + area.origin[2], Number.increment(q.r))
						)
				),
				(x, y, z, r) => sees(x + ox, y + oy, z + oz, r)
			)
		}
		Option.map(area.block, block => {
			Option.map(block.bind, bind => {
				pass.setPipeline(paint.pipes.block)
				pass.setBindGroup(1, bind)
				pass.setBindGroup(2, paint.charts)
				paint.faces.project(pass, block, {least: 2.8, sees, square: false}, 8)
			})
		})
	}
}
