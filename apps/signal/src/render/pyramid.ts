// How far one can see through each part of the picture, in ever coarser steps: what lies behind is not drawn.
import {Array, Number} from 'effect'

import {Held} from './meter.ts'

const LEVELS = 6

export type Reduction = {readonly first: GPUComputePipeline; readonly reduce: GPUComputePipeline}

export class Pyramid {
	private readonly device: GPUDevice
	private readonly programs: Reduction
	private tree: ReturnType<Pyramid['over']>

	constructor(device: GPUDevice, programs: Reduction) {
		this.device = device
		this.programs = programs
		// Of no picture yet: it hides nothing.
		this.tree = this.over(
			device.createTexture({format: 'depth24plus', size: [1, 1], usage: GPUTextureUsage.TEXTURE_BINDING})
		)
	}

	get texture() {
		return this.tree.texture
	}

	// A new one only for a page of another size.
	fit(depth: GPUTexture) {
		if (this.tree.depth === depth) return
		this.tree.texture.destroy()
		this.tree = this.over(depth)
	}

	private over(depth: GPUTexture) {
		const width = Math.ceil(depth.width / 128) * 32
		const height = Math.ceil(depth.height / 128) * 32
		const texture = this.device.createTexture({
			format: 'r32float',
			label: Held.Target,
			mipLevelCount: LEVELS,
			size: [width, height],
			usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
		})
		const views = Array.makeBy(LEVELS, baseMipLevel => texture.createView({baseMipLevel, mipLevelCount: 1}))
		return {
			depth,
			steps: Array.map(views, (view, i) => {
				const pipeline = i === 0 ? this.programs.first : this.programs.reduce
				return {
					group: this.device.createBindGroup({
						entries: [
							{binding: i === 0 ? 0 : 1, resource: views[Number.decrement(i)] ?? depth.createView()},
							{binding: 2, resource: view}
						],
						layout: pipeline.getBindGroupLayout(0)
					}),
					pipeline,
					x: Math.ceil(width / 2 ** i / 8),
					y: Math.ceil(height / 2 ** i / 8)
				}
			}),
			texture
		}
	}

	build(pass: GPUComputePassEncoder) {
		for (const step of this.tree.steps) {
			pass.setPipeline(step.pipeline)
			pass.setBindGroup(0, step.group)
			pass.dispatchWorkgroups(step.x, step.y)
		}
	}
}
