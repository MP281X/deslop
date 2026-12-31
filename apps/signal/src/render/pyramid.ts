// How far one can see through each part of the picture, in ever coarser steps: what lies behind is not drawn.
import {Array, Number, Option} from 'effect'

import {Held} from './meter.ts'

const LEVELS = 6

export type Reduction = {readonly first: GPUComputePipeline; readonly reduce: GPUComputePipeline}

export class Pyramid {
	private readonly device: GPUDevice
	private readonly programs: Reduction
	private tree = Option.none<ReturnType<Pyramid['over']>>()
	private readonly blank: GPUTexture

	constructor(device: GPUDevice, programs: Reduction) {
		this.device = device
		this.programs = programs
		this.blank = this.levels(1, 1, 1)
	}

	private levels(width: number, height: number, mipLevelCount: number) {
		return this.device.createTexture({
			format: 'r32float',
			label: Held.Target,
			mipLevelCount,
			size: [width, height],
			usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
		})
	}

	// A new one only for a page of another size.
	fit(depth: GPUTexture) {
		if (Option.exists(this.tree, tree => tree.depth === depth)) return
		Option.map(this.tree, tree => {
			tree.texture.destroy()
		})
		this.tree = Option.some(this.over(depth))
	}

	private over(depth: GPUTexture) {
		const width = Math.ceil(depth.width / 128) * 32
		const height = Math.ceil(depth.height / 128) * 32
		const texture = this.levels(width, height, LEVELS)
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
		for (const step of Option.getOrUndefined(this.tree)?.steps ?? []) {
			pass.setPipeline(step.pipeline)
			pass.setBindGroup(0, step.group)
			pass.dispatchWorkgroups(step.x, step.y)
		}
	}

	view(options: {readonly blank: boolean}) {
		const tree = Option.filter(this.tree, () => !options.blank)
		return (Option.getOrUndefined(tree)?.texture ?? this.blank).createView()
	}
}
