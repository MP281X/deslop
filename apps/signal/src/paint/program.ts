import {Effect} from 'effect'

import {makeGround} from './ground.ts'
import type {Ground} from './ground.ts'
import {STRIDE} from './pen.ts'
import type {Pen} from './pen.ts'
import {makePrints} from './prints.ts'
import type {Prints} from './prints.ts'
import strokes from './strokes.wgsl?raw'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
// One draw in the street's own depth buffer and lighting bind group.
import {Shader} from '#render/shader.ts'

export const makeProgram = Effect.fnUntraced(function* (engine: Engine, pen: Pen, prints: Prints, ground: Ground) {
	const device: GPUDevice = engine.device
	const drawn = new Shader(device, 'Fight strokes', common + strokes)
	const program = yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: false, format: engine.glass.depthFormat},
			fragment: {
				...drawn.stage('markInk'),
				targets: [
					{
						blend: {
							alpha: {dstFactor: 'one', srcFactor: 'zero'},
							color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
						},
						format: engine.glass.format
					}
				]
			},
			label: 'Fight strokes',
			layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout]}),
			multisample: {count: engine.glass.samples},
			vertex: {
				...drawn.stage('mark'),
				buffers: [
					{
						arrayStride: STRIDE * 4,
						attributes: [
							{format: 'float32x4', offset: 0, shaderLocation: 0},
							{format: 'float32x2', offset: 16, shaderLocation: 1},
							{format: 'float32x2', offset: 24, shaderLocation: 2},
							{format: 'float32x4', offset: 32, shaderLocation: 3}
						]
					}
				]
			}
		})
	)
	const [print, press] = yield* Effect.all([makePrints(engine, drawn, prints), makeGround(engine, ground)], {
		concurrency: 'unbounded'
	})
	const vertices = device.createBuffer({
		label: Held.Effect,
		size: pen.vertices.byteLength,
		usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
	})
	const indices = device.createBuffer({
		label: Held.Effect,
		size: pen.indices.byteLength,
		usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST
	})
	return (pass: GPURenderPassEncoder) => {
		print(pass)
		press(pass)
		if (pen.size === 0) return
		device.queue.writeBuffer(vertices, 0, pen.vertices, 0, pen.count * STRIDE)
		device.queue.writeBuffer(indices, 0, pen.indices, 0, pen.size + (pen.size % 2))
		pass.setPipeline(program)
		pass.setVertexBuffer(0, vertices)
		pass.setIndexBuffer(indices, 'uint16')
		pass.drawIndexed(pen.size)
	}
})
