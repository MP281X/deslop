import {Effect} from 'effect'

import birds from './birds.wgsl?raw'
import type {Picture} from './effects.ts'
import {makeTracks} from './lay.ts'
import {Sheaves} from './sheaves.ts'
import url from './wheat.bin?url'
import wheat from './wheat.wgsl?raw'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'
import {Parcel} from '#rules/parcel.ts'
import {loadParcel} from '#stretch/loader.ts'

const program = Effect.fnUntraced(function* (
	engine: Engine,
	spec: {
		readonly buffers: readonly GPUVertexBufferLayout[]
		readonly code: string
		readonly fragment: string
		readonly groups: readonly GPUBindGroupLayout[]
		readonly vertex: string
	}
) {
	const device: GPUDevice = engine.device
	const module = device.createShaderModule({code: common + spec.code, label: spec.vertex})
	return yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: true, format: engine.glass.depthFormat},
			fragment: {entryPoint: spec.fragment, module, targets: [{format: engine.glass.format}]},
			layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, ...spec.groups]}),
			multisample: {count: engine.glass.samples},
			vertex: {buffers: [...spec.buffers], entryPoint: spec.vertex, module}
		})
	)
})

function shape(device: GPUDevice, bytes: Uint8Array, usage: number) {
	const buffer = device.createBuffer({mappedAtCreation: true, size: Math.ceil(bytes.byteLength / 4) * 4, usage})
	new Uint8Array(buffer.getMappedRange()).set(bytes)
	buffer.unmap()
	return buffer
}

export const makeBirds = Effect.fnUntraced(function* (engine: Engine) {
	const flock = yield* program(engine, {buffers: [], code: birds, fragment: 'f', groups: [], vertex: 'v'})
	return (pass: GPURenderPassEncoder) => {
		pass.setPipeline(flock)
		pass.draw(12, 72)
	}
})

export const makeWheat = Effect.fnUntraced(function* (engine: Engine) {
	const device: GPUDevice = engine.device
	const layout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {}, visibility: GPUShaderStage.VERTEX},
			{binding: 1, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}
		]
	})
	const [data, tracks, pipeline] = yield* Effect.all(
		[
			loadParcel(url),
			makeTracks(device),
			program(engine, {
				buffers: [
					{
						arrayStride: 32,
						attributes: [
							{format: 'float32x4', offset: 0, shaderLocation: 0},
							{format: 'float32x4', offset: 16, shaderLocation: 1}
						]
					},
					{
						arrayStride: 32,
						attributes: [
							{format: 'float32x4', offset: 0, shaderLocation: 2},
							{format: 'float32x4', offset: 16, shaderLocation: 3}
						],
						stepMode: 'instance'
					}
				],
				code: wheat,
				fragment: 'wheat',
				groups: [layout],
				vertex: 'sheaf'
			})
		],
		{concurrency: 'unbounded'}
	)
	const group = device.createBindGroup({
		entries: [
			{binding: 0, resource: {buffer: tracks.bodies}},
			{binding: 1, resource: {buffer: tracks.cells}}
		],
		layout
	})
	const parcel = new Parcel(data)
	const vertices = shape(device, parcel.bytes(), GPUBufferUsage.VERTEX)
	const indices = shape(device, parcel.bytes(), GPUBufferUsage.INDEX)
	const field = new Sheaves(parcel)
	const instances = device.createBuffer({
		size: field.data.byteLength,
		usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
	})
	const state = {n: 0}
	return {
		draw(pass: GPURenderPassEncoder) {
			if (state.n === 0) return
			pass.setPipeline(pipeline)
			pass.setBindGroup(1, group)
			pass.setVertexBuffer(0, vertices)
			pass.setVertexBuffer(1, instances)
			pass.setIndexBuffer(indices, 'uint16')
			for (const run of field.runs) if (run.count > 0) pass.drawIndexed(run.corners, run.count, run.start, 0, run.from)
		},
		update(frame: Picture) {
			state.n = 0
			if (frame.metres <= 76 || frame.metres >= 264) return
			tracks.step(frame)
			state.n = field.look(frame.cam, frame.aspect)
			if (state.n > 0) device.queue.writeBuffer(instances, 0, field.data, 0, state.n * 8)
		}
	}
})
