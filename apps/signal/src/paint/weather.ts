// Both atmospheric draws use the scene's depth, without writing into it.
import {Effect} from 'effect'

import bolt from './bolt.wgsl?raw'
import {Gust} from './gust.ts'
import leaf from './leaf.wgsl?raw'
import {Lightning} from './lightning.ts'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'

const program = Effect.fnUntraced(function* (
	engine: Engine,
	spec: {
		readonly code: string
		readonly corners: number
		readonly fragment: string
		readonly instances: number
		readonly source: Gust | Lightning
		readonly topology: GPUPrimitiveTopology
		readonly vertex: string
	}
) {
	const device: GPUDevice = engine.device
	const module = device.createShaderModule({code: common + spec.code, label: spec.vertex})
	const buffer = device.createBuffer({
		size: spec.source.words.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	const layout = device.createBindGroupLayout({
		entries: [{binding: 0, buffer: {}, visibility: GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT}]
	})
	const group = device.createBindGroup({entries: [{binding: 0, resource: {buffer}}], layout})
	const pipeline = yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: false, format: engine.glass.depthFormat},
			fragment: {
				entryPoint: spec.fragment,
				module,
				targets: [
					{
						blend: {
							alpha: {dstFactor: 'one', srcFactor: 'zero'},
							color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'}
						},
						format: engine.glass.format
					}
				]
			},
			label: spec.vertex,
			layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, layout]}),
			multisample: {count: engine.glass.samples},
			primitive: {topology: spec.topology},
			vertex: {entryPoint: spec.vertex, module}
		})
	)
	return (pass: GPURenderPassEncoder) => {
		if (spec.source.count === 0) return
		device.queue.writeBuffer(buffer, 0, spec.source.words)
		pass.setBindGroup(1, group)
		pass.setPipeline(pipeline)
		pass.draw(spec.corners, spec.instances * spec.source.count)
	}
})

export const makeWeather = Effect.fnUntraced(function* (engine: Engine) {
	const gust = new Gust()
	const lightning = new Lightning()
	const [thread, leaves] = yield* Effect.all(
		[
			program(engine, {
				code: bolt,
				corners: 114,
				fragment: 'boltLight',
				instances: 15,
				source: lightning,
				topology: 'triangle-strip',
				vertex: 'boltThread'
			}),
			program(engine, {
				code: leaf,
				corners: 96,
				fragment: 'paint',
				instances: 1,
				source: gust,
				topology: 'triangle-list',
				vertex: 'blade'
			})
		],
		{concurrency: 'unbounded'}
	)
	return {
		draw(pass: GPURenderPassEncoder) {
			thread(pass)
			leaves(pass)
		},
		gust,
		lightning
	}
})
