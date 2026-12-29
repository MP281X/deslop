import {Array, Effect, Number, pipe} from 'effect'

import {Dice, acrossEdges} from './dice.ts'
import {STROKE_BUFFERS, STROKE_CORNERS, grainOf} from './paper.ts'
// The gouache sky. Its clouds are painted on the device and change slowly for ever; the shared clock decides all of it, so
// friends see one sky. One map of the whole round holds two moments, a half each and 30 s apart, and the shader goes from
// one to the other: how much cloud, which way a stroke faces, how much it looks up, and a sheet of brush for the air.
import {Shader} from './shader.ts'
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

export const SKY_TEXTURE_BYTES = WIDE * HIGH * 2 * 4
export const SKY_BUFFER_BYTES = BODIES * ROOM

type Moment = {readonly clouds: number; readonly nth: number}

type SkyPipes = {
	readonly copy: GPURenderPipeline
	readonly hair: GPURenderPipeline
	readonly mass: GPURenderPipeline
	readonly tone: GPURenderPipeline
	readonly wipe: GPURenderPipeline
}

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

	private constructor(device: GPUDevice, bind: GPUBindGroup, pipes: SkyPipes) {
		this.device = device
		this.bind = bind
		this.mass = pipes.mass
		this.tone = pipes.tone
		this.wipe = pipes.wipe
		this.texture = device.createTexture({
			format: FORMAT,
			label: 'Painted clouds',
			size: [WIDE, HIGH * 2],
			usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		})
		this.view = this.texture.createView()
		this.room = device.createBuffer({
			label: 'Cloud strokes',
			size: SKY_BUFFER_BYTES,
			usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
		})
		this.air(pipes.hair, pipes.copy)
	}

	static readonly make = Effect.fnUntraced(function* (
		device: GPUDevice,
		random: GPUTexture,
		wrap: GPUSampler,
		onCompiled: () => void
	) {
		const drawn = new Shader(device, 'Painted clouds', skyWgsl)
		const grain = grainOf(device, random, wrap)
		function make(entryPoint: string, target: GPUColorTargetState, vertex = 'lay') {
			return Effect.tap(
				Effect.promise(() =>
					device.createRenderPipelineAsync({
						fragment: {...drawn.stage(entryPoint), targets: [target]},
						layout: grain.layout,
						primitive: {topology: 'triangle-strip'},
						vertex: {...drawn.stage(vertex), buffers: STROKE_BUFFERS}
					})
				),
				() => Effect.sync(onCompiled)
			)
		}
		const still = {dstFactor: 'one', srcFactor: 'zero'} as const
		const pipes = yield* Effect.all(
			{
				copy: Effect.tap(
					Effect.promise(() =>
						device.createRenderPipelineAsync({
							fragment: {...drawn.stage('keep'), targets: [{format: FORMAT, writeMask: GPUColorWrite.ALPHA}]},
							layout: 'auto',
							vertex: drawn.stage('all')
						})
					),
					() => Effect.sync(onCompiled)
				),
				hair: make('hair', {blend: {alpha: OVER, color: OVER}, format: 'r8unorm'}, 'sweep'),
				mass: make('mass', {
					blend: {alpha: still, color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'}},
					format: FORMAT,
					writeMask: GPUColorWrite.RED
				}),
				tone: make('tone', {
					blend: {alpha: still, color: OVER},
					format: FORMAT,
					writeMask: GPUColorWrite.GREEN + GPUColorWrite.BLUE
				}),
				wipe: Effect.tap(
					Effect.promise(() =>
						device.createRenderPipelineAsync({
							fragment: {
								...drawn.stage('bare'),
								targets: [{format: FORMAT, writeMask: GPUColorWrite.RED + GPUColorWrite.GREEN + GPUColorWrite.BLUE}]
							},
							layout: 'auto',
							vertex: drawn.stage('all')
						})
					),
					() => Effect.sync(onCompiled)
				)
			},
			{concurrency: 'unbounded'}
		)
		return new Sky(device, grain.group, pipes)
	})

	// The brush for the air, once.
	private air(brush: GPURenderPipeline, copy: GPURenderPipeline) {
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
