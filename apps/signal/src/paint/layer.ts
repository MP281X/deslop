// Triangles over the picture, behind whatever stands before them: the strokes, and the marks on the ground.
import {Effect} from 'effect'

import type {Engine} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
import {makeProgram} from '#render/programs.ts'
import type {ProgramOptions} from '#render/programs.ts'
import type {Shader} from '#render/shader.ts'

export type Layer = {
	readonly drawn: Shader
	readonly indices: Uint16Array
	readonly program: ProgramOptions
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
	const program = yield* makeProgram(
		{device, glass: engine.glass, shader: layer.drawn},
		layer.program,
		device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, group]})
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
