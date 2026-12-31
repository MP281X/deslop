// All of it in the street's own depth buffer and lighting bind group.
import {Array, Effect} from 'effect'

import {makeGround} from './ground.ts'
import type {Ground} from './ground.ts'
import {makeLayer} from './layer.ts'
import {STRIDE} from './pen.ts'
import type {Pen} from './pen.ts'
import {makePrints} from './prints.ts'
import type {Prints} from './prints.ts'
import strokes from './strokes.wgsl?raw'
import {VALUES} from './values.ts'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'
import {Shader} from '#render/shader.ts'

export const makeProgram = Effect.fnUntraced(function* (engine: Engine, pen: Pen, prints: Prints, ground: Ground) {
	const queue: GPUQueue = engine.device.queue
	const drawn = new Shader(engine.device, 'Fight strokes', common + strokes)
	const dyes = new Float32Array(VALUES.dyes.length * 4)
	const [layer, print, press] = yield* Effect.all(
		[
			makeLayer(engine, {
				blend: {
					alpha: {dstFactor: 'one', srcFactor: 'zero'},
					color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
				},
				drawn,
				fragment: 'markInk',
				indices: pen.indices,
				label: 'Fight strokes',
				layout: {
					arrayStride: STRIDE * 4,
					attributes: [
						{format: 'float32x4', offset: 0, shaderLocation: 0},
						{format: 'float32x2', offset: 16, shaderLocation: 1},
						{format: 'float32x2', offset: 24, shaderLocation: 2},
						{format: 'float32x4', offset: 32, shaderLocation: 3}
					]
				},
				vertex: 'mark',
				vertices: pen.vertices,
				words: dyes
			}),
			makePrints(engine, drawn, prints),
			makeGround(engine, ground)
		],
		{concurrency: 'unbounded'}
	)
	return (pass: GPURenderPassEncoder) => {
		print(pass)
		press(pass)
		if (pen.size === 0) return
		Array.forEach(VALUES.dyes, (dye, nth) => {
			dyes.set(dye, nth * 4)
		})
		queue.writeBuffer(layer.vertices, 0, pen.vertices, 0, pen.count * STRIDE)
		queue.writeBuffer(layer.indices, 0, pen.indices, 0, pen.size + (pen.size % 2))
		layer.draw(pass, pen.size)
	}
})
