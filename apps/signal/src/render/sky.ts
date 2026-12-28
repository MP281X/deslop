// The gouache sky. Its clouds are painted on the device and change slowly for ever; the shared clock decides all of it, so
// friends see one sky. One map of the whole round holds two moments, a half each and 30 s apart, and the shader goes from
// one to the other: how much cloud, which way a stroke faces, how much it looks up, and a sheet of brush for the air.
import {Array, Number, pipe} from 'effect'

import {Dice, acrossEdges} from './dice.ts'
import {STROKE_BUFFERS, STROKE_CORNERS, grainOf} from './paper.ts'
import {BODIES, cloudStrokes} from './sky-clouds.ts'
import skyWgsl from './sky.wgsl?raw'

import {forRange} from '#rules/math.ts'

const WIDE = 2048
const HIGH = 272
// Seconds between two moments.
const STEP = 30
const FORMAT = 'rgba8unorm'
// Bytes kept for the strokes of one cloud.
const ROOM = 57_600
const OVER = {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'} as const
// Of the brush for the air: how many, half length, half width, how far from grey.
const AIR = [
	[90, 0.3, 0.11, 0.34],
	[170, 0.22, 0.06, 0.42],
	[150, 0.15, 0.022, 0.5]
] as const

type Moment = {readonly clouds: number; readonly nth: number}

export class Sky {
	readonly texture: GPUTexture
	private readonly bind: GPUBindGroup
	private readonly device: GPUDevice
	// Which moment stands in which half, and how many of its clouds.
	private readonly done: [Moment, Moment] = [
		{clouds: 0, nth: -1},
		{clouds: 0, nth: -1}
	]
	private readonly mass: GPURenderPipeline
	private readonly room: GPUBuffer
	private readonly tone: GPURenderPipeline
	private readonly view: GPUTextureView
	private readonly wipe: GPURenderPipeline

	constructor(device: GPUDevice, random: GPUTexture, wrap: GPUSampler) {
		this.device = device
		this.texture = device.createTexture({
			format: FORMAT,
			label: 'Painted clouds',
			size: [WIDE, HIGH * 2],
			usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		})
		this.view = this.texture.createView()
		this.room = device.createBuffer({
			label: 'Cloud strokes',
			size: BODIES * ROOM,
			usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
		})
		const module = device.createShaderModule({code: skyWgsl, label: 'Painted clouds'})
		const grain = grainOf(device, random, wrap)
		this.bind = grain.group
		function make(entryPoint: string, target: GPUColorTargetState, vertex = 'lay') {
			return device.createRenderPipeline({
				fragment: {entryPoint, module, targets: [target]},
				layout: grain.layout,
				primitive: {topology: 'triangle-strip'},
				vertex: {buffers: STROKE_BUFFERS, entryPoint: vertex, module}
			})
		}
		const still = {dstFactor: 'one', srcFactor: 'zero'} as const
		// The mass goes into red, its turn and light into green and blue, the air into alpha.
		this.mass = make('mass', {
			blend: {alpha: still, color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'}},
			format: FORMAT,
			writeMask: GPUColorWrite.RED
		})
		this.tone = make('tone', {
			blend: {alpha: still, color: OVER},
			format: FORMAT,
			writeMask: GPUColorWrite.GREEN + GPUColorWrite.BLUE
		})
		this.wipe = device.createRenderPipeline({
			fragment: {
				entryPoint: 'bare',
				module,
				targets: [{format: FORMAT, writeMask: GPUColorWrite.RED + GPUColorWrite.GREEN + GPUColorWrite.BLUE}]
			},
			layout: 'auto',
			vertex: {entryPoint: 'all', module}
		})
		this.air(make('hair', {blend: {alpha: OVER, color: OVER}, format: 'r8unorm'}, 'sweep'), module)
	}

	// The brush for the air, once.
	private air(brush: GPURenderPipeline, module: GPUShaderModule) {
		const r = new Dice(317)
		const strokes = Float32Array.from(
			pipe(
				AIR,
				Array.flatMap(kind => Array.replicate(kind, kind[0])),
				Array.flatMap(kind => {
					const x = r.next()
					const y = r.next()
					const long = kind[1] * r.next(0.6, 1.3)
					const wide = kind[2] * r.next(0.5, 1.3)
					const high = wide * 1.2 + long * 0.12
					const seed = r.next()
					const form = [r.next(-0.05, 0.05), r.next(-0.06, 0.06), 0.5 + (r.next() - 0.5) * kind[3] * 1.3, seed]
					return Array.flatMap(acrossEdges(x, long), a =>
						Array.flatMap(acrossEdges(y, high), b => [x + a, y + b, long, wide, ...form, 0, 0, 0, 0])
					)
				})
			)
		)
		const buffer = this.device.createBuffer({
			size: strokes.byteLength,
			usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
		})
		this.device.queue.writeBuffer(buffer, 0, strokes)
		const tile = this.device.createTexture({
			format: 'r8unorm',
			size: [WIDE, HIGH * 2],
			usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		})
		const encoder = this.device.createCommandEncoder()
		const sweep = encoder.beginRenderPass({
			colorAttachments: [{clearValue: [0.5, 0.5, 0.5, 1], loadOp: 'clear', storeOp: 'store', view: tile.createView()}]
		})
		sweep.setPipeline(brush)
		sweep.setBindGroup(0, this.bind)
		sweep.setVertexBuffer(0, buffer)
		sweep.draw(STROKE_CORNERS, strokes.length / 12)
		sweep.end()
		const copy = this.device.createRenderPipeline({
			fragment: {entryPoint: 'keep', module, targets: [{format: FORMAT, writeMask: GPUColorWrite.ALPHA}]},
			layout: 'auto',
			vertex: {entryPoint: 'all', module}
		})
		const pass = encoder.beginRenderPass({
			colorAttachments: [{clearValue: [0, 0.5, 0.5, 0.5], loadOp: 'clear', storeOp: 'store', view: this.view}]
		})
		pass.setPipeline(copy)
		pass.setBindGroup(
			0,
			this.device.createBindGroup({
				entries: [{binding: 2, resource: tile.createView()}],
				layout: copy.getBindGroupLayout(0)
			})
		)
		pass.draw(3)
		pass.end()
		this.device.queue.submit([encoder.finish()])
		buffer.destroy()
		tile.destroy()
	}

	private clouds(nth: number) {
		const moment = this.done[nth % 2 === 0 ? 0 : 1]
		return moment.nth === nth ? moment.clouds : 0
	}

	private paint(nth: number, from: number, to: number) {
		const side = nth % 2 === 0 ? 0 : 1
		const encoder = this.device.createCommandEncoder()
		const pass = encoder.beginRenderPass({
			colorAttachments: [{loadOp: 'load', storeOp: 'store', view: this.view}],
			label: 'Clouds'
		})
		pass.setViewport(0, side * HIGH, WIDE, HIGH, 0, 1)
		pass.setScissorRect(0, side * HIGH, WIDE, HIGH)
		if (from === 0) {
			pass.setPipeline(this.wipe)
			pass.draw(3)
		}
		pass.setBindGroup(0, this.bind)
		forRange(from, to, cloud => {
			const strokes = cloudStrokes(cloud, nth * STEP)
			this.device.queue.writeBuffer(this.room, cloud * ROOM, strokes)
			pass.setVertexBuffer(0, this.room, cloud * ROOM)
			for (const pipeline of [this.mass, this.tone]) {
				pass.setPipeline(pipeline)
				pass.draw(STROKE_CORNERS, strokes.length / 12, 0, 0)
				// Once more, for what runs over where the round is closed.
				pass.draw(STROKE_CORNERS, strokes.length / 12, STROKE_CORNERS, 0)
			}
		})
		pass.end()
		this.device.queue.submit([encoder.finish()])
		this.done[side] = {clouds: to, nth}
	}

	// Before each picture, nearly always nothing. Every 30 s the half that is no longer seen gets the next moment, a cloud
	// a picture, while it does not count yet; after a leap of the clock both at once.
	step(seconds: number) {
		const now = Math.floor(Math.fround(seconds) / STEP)
		const next = Number.increment(now)
		if (this.clouds(now) < BODIES) {
			this.paint(now, 0, BODIES)
			this.paint(next, 0, BODIES)
		} else if (this.clouds(next) < BODIES) {
			this.paint(next, this.clouds(next), Number.increment(this.clouds(next)))
		}
	}

	destroy() {
		this.texture.destroy()
		this.room.destroy()
	}
}
