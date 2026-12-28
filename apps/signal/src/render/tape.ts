// What the eye's lists draw, laid down when they are made and played into every picture until they are made anew.
import {Array} from 'effect'

// The part of a pass that a list needs.
export type Brush = {
	readonly draw: GPURenderPassEncoder['draw']
	readonly drawIndexed: GPURenderPassEncoder['drawIndexed']
	readonly setBindGroup: (index: number, group: GPUBindGroup) => void
	readonly setIndexBuffer: GPURenderPassEncoder['setIndexBuffer']
	readonly setPipeline: GPURenderPassEncoder['setPipeline']
	readonly setVertexBuffer: GPURenderPassEncoder['setVertexBuffer']
}

export class Tape implements Brush {
	private readonly steps = Array.empty<(pass: Brush) => void>()

	private lay(step: (pass: Brush) => void) {
		this.steps[this.steps.length] = step
	}

	draw(...of: Parameters<Brush['draw']>) {
		this.lay(pass => pass.draw(...of))
	}

	drawIndexed(...of: Parameters<Brush['drawIndexed']>) {
		this.lay(pass => pass.drawIndexed(...of))
	}

	setBindGroup(index: number, group: GPUBindGroup) {
		this.lay(pass => pass.setBindGroup(index, group))
	}

	setIndexBuffer(...of: Parameters<Brush['setIndexBuffer']>) {
		this.lay(pass => pass.setIndexBuffer(...of))
	}

	setPipeline(program: GPURenderPipeline) {
		this.lay(pass => pass.setPipeline(program))
	}

	setVertexBuffer(...of: Parameters<Brush['setVertexBuffer']>) {
		this.lay(pass => pass.setVertexBuffer(...of))
	}

	// Empty again, to lay it anew.
	wind() {
		this.steps.length = 0
		return this
	}

	play(pass: Brush) {
		for (const step of this.steps) step(pass)
	}
}
