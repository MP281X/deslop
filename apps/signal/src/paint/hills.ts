// The mountains and smoke behind Lisbon. The six mip levels are the painter's
// original WebGPU dabs, resolved once instead of redrawn on every phone.
import {Array, Effect} from 'effect'

import type {Picture} from './effects.ts'
import url from './hills.bin?url'
import hills from './hills.wgsl?raw'
import {program, shape} from './outdoors.ts'

import type {Engine} from '#render/engine.ts'
import {forRange, smooth, u32} from '#rules/math.ts'
import {Parcel} from '#rules/parcel.ts'
import {loadParcel} from '#stretch/loader.ts'

const WIDTH = 1024
const HEIGHT = 512
const LEVELS = 6
const SECTORS = 16

export const makeHills = Effect.fnUntraced(function* (engine: Engine) {
	const device: GPUDevice = engine.device
	const layout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {}, visibility: GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT},
			{binding: 1, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 2, sampler: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const [data, wood, hill] = yield* Effect.all(
		[
			loadParcel(url),
			program(engine, {
				alpha: true,
				buffers: [
					{
						arrayStride: 64,
						attributes: Array.makeBy(4, shaderLocation => ({
							format: 'float32x4' as const,
							offset: shaderLocation * 16,
							shaderLocation
						})),
						stepMode: 'instance'
					}
				],
				code: hills,
				fragment: 'wood',
				groups: [layout],
				strip: true,
				vertex: 'tree'
			}),
			program(engine, {
				alpha: true,
				buffers: [
					{
						arrayStride: 24,
						attributes: Array.makeBy(2, shaderLocation => ({
							format: 'float32x3' as const,
							offset: shaderLocation * 12,
							shaderLocation
						}))
					}
				],
				code: hills,
				fragment: 'land',
				groups: [layout],
				vertex: 'hill'
			})
		],
		{concurrency: 'unbounded'}
	)
	const parcel = new Parcel(data)
	const bytes = parcel.bytes()
	const texture = device.createTexture({
		format: 'rgba8unorm',
		mipLevelCount: LEVELS,
		size: [WIDTH, HEIGHT],
		usage: GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.COPY_DST
	})
	const from = {byte: 0}
	forRange(0, LEVELS, mipLevel => {
		const w = WIDTH / 2 ** mipLevel
		const h = HEIGHT / 2 ** mipLevel
		device.queue.writeTexture({mipLevel, texture}, bytes, {bytesPerRow: w * 4, offset: from.byte}, [w, h])
		from.byte += w * h * 4
	})
	const atlas = texture.createView()
	const trees = shape(device, parcel.bytes(), GPUBufferUsage.VERTEX)
	const points = shape(device, parcel.bytes(), GPUBufferUsage.VERTEX)
	const indices = shape(device, parcel.bytes(), GPUBufferUsage.INDEX)
	const now = parcel.floats()
	const sectors = parcel.words()
	const each = indices.size / 2 / sectors.length
	const buffer = device.createBuffer({size: now.byteLength, usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST})
	const group = device.createBindGroup({
		entries: [
			{binding: 0, resource: {buffer}},
			{binding: 1, resource: atlas},
			{binding: 2, resource: device.createSampler({magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear'})}
		],
		layout
	})
	const state = {show: false, yaw: 0}
	return {
		draw(pass: GPURenderPassEncoder) {
			if (!state.show) return
			pass.setBindGroup(1, group)
			pass.setPipeline(wood)
			pass.setVertexBuffer(0, trees)
			pass.draw(10, trees.size / 64)
			pass.setPipeline(hill)
			pass.setVertexBuffer(0, points)
			pass.setIndexBuffer(indices, 'uint16')
			forRange(0, sectors.length, i => {
				const a = ((u32(sectors, i) + 0.5) / SECTORS) * Math.PI * 2 - state.yaw
				if (Math.cos(a) > Math.cos(1.18 + Math.PI / SECTORS)) pass.drawIndexed(each, 1, i * each)
			})
		},
		update(frame: Picture) {
			state.show = frame.metres < 104.5
			if (state.show) {
				state.yaw = frame.cam[3]
				now[0] = frame.clock + 3.24
				now[1] = 1 - smooth(frame.metres, 87, 104.5)
				device.queue.writeBuffer(buffer, 0, now)
			}
		}
	}
})
