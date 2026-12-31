// Triangles over the picture, behind whatever stands before them: the strokes, and the marks on the ground.
import {Effect} from 'effect'

import type {Engine} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
import type {Shader} from '#render/shader.ts'

export type Layer = {
	readonly blend: GPUBlendState
	readonly drawn: Shader
	readonly fragment: string
	readonly indices: Uint16Array
	readonly label: string
	readonly layout: GPUVertexBufferLayout
	readonly vertex: string
	readonly vertices: Float32Array
	readonly words: Float32Array<ArrayBuffer>
}

export function hold(device: GPUDevice, size: number, usage: number) {
	return device.createBuffer({label: Held.Effect, size, usage: usage + GPUBufferUsage.COPY_DST})
}

export const makeLayer = Effect.fnUntraced(function* (engine: Engine, layer: Layer) {
	const device: GPUDevice = engine.device
	const group = device.createBindGroupLayout({
		entries: [{binding: 0, buffer: {}, visibility: GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT}]
	})
	const program = yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: false, format: engine.glass.depthFormat},
			fragment: {...layer.drawn.stage(layer.fragment), targets: [{blend: layer.blend, format: engine.glass.format}]},
			label: layer.label,
			layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, group]}),
			vertex: {...layer.drawn.stage(layer.vertex), buffers: [layer.layout]}
		})
	)
	const vertices = hold(device, layer.vertices.byteLength, GPUBufferUsage.VERTEX)
	const indices = hold(device, layer.indices.byteLength, GPUBufferUsage.INDEX)
	const buffer = hold(device, layer.words.byteLength, GPUBufferUsage.UNIFORM)
	const uniforms = device.createBindGroup({entries: [{binding: 0, resource: {buffer}}], layout: group})
	return {
		draw: (pass: GPURenderPassEncoder, size: number) => {
			device.queue.writeBuffer(buffer, 0, layer.words)
			pass.setPipeline(program)
			pass.setBindGroup(1, uniforms)
			pass.setVertexBuffer(0, vertices)
			pass.setIndexBuffer(indices, 'uint16')
			pass.drawIndexed(size)
		},
		indices,
		vertices
	}
})
