// The plane a stroke tears the picture along. It stays where it was cut until the torn sheet is gone.
import {Number, Option} from 'effect'

import {bufferOf} from './buffers.ts'
import type {RenderStateOptions} from './engine.ts'
import {Held} from './meter.ts'
import type {Look} from './sunlight.ts'

import {f32, forRange} from '#rules/math.ts'

type Cut = Option.Option.Value<NonNullable<RenderStateOptions['cut']>>

export class Tear {
	readonly buffer: GPUBuffer
	private readonly words = new Float32Array(16)
	private readonly queue: GPUQueue
	private torn = false

	constructor(device: GPUDevice) {
		this.queue = device.queue
		this.buffer = bufferOf(device, Held.Other, GPUBufferUsage.UNIFORM, this.words.byteLength)
	}

	step(view: Float32Array, look: Look, state: RenderStateOptions) {
		const style = state.style ?? 1
		const cut = state.cut ?? Option.none()
		const was = this.torn
		this.torn = style > 0 && style < 1
		if (!this.torn || (was && Option.isNone(cut))) return
		const y = Math.tan(look.angle * 0.5)
		const x = y * look.aspect
		// Rays from the eye, one metre ahead.
		forRange(0, 4, j => {
			const at = 4 * j
			this.words.set([f32(view, at) * x, f32(view, Number.increment(at)) * y, -f32(view, at + 3)], at)
		})
		Option.map(cut, one => {
			this.turn(view, one, {x, y})
		})
		this.words.set([state.flip === true ? -1 : 1], 15)
		this.queue.writeBuffer(this.buffer, 0, this.words)
	}

	// Through the place he hit, along the way of the blade.
	private turn(view: Float32Array, cut: Cut, reach: {readonly x: number; readonly y: number}) {
		function axis(i: number) {
			return f32(view, i) * cut.x + f32(view, 4 + i) * cut.y + f32(view, 8 + i) * cut.z + f32(view, 12 + i)
		}
		const w = Number.max(1e-5, axis(3))
		const cx = (axis(0) / w) * reach.x
		const cy = (axis(1) / w) * reach.y
		const cos = Math.cos(0.97 - cut.a)
		const sin = Math.sin(0.97 - cut.a)
		forRange(0, 4, col => {
			const j = col * 4
			const z = f32(this.words, j + 2)
			const x = f32(this.words, j) + cx * z
			const y = f32(this.words, Number.increment(j)) + cy * z
			this.words.set([cos * x - sin * y + (0.01 / 7) * z, sin * x + cos * y + z / 7], j)
		})
	}
}
