import {Array, Effect, Number, Option, Predicate} from 'effect'

import {DYE} from './pen.ts'
import type {Pen} from './pen.ts'

import type {Standing} from '#hands/subject.ts'
import {SKIN_BUFFERS} from '#render/cast.ts'
import type {Engine} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
// Reuse the figure already skinned in this picture. The liquid silhouette
// still needs its skin when it has left the painted and shadow passes.
import type {Shader} from '#render/shader.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Vec} from '#rules/vector.ts'
import {ENEMIES} from '#rules/wire.ts'

const COLOURS = [
	[0.045, 0.032, 0.072],
	[1, 0.958, 0.852],
	[1, 0.235, 0.066],
	[0.56, 0.062, 0.075],
	[0.4, 0.3, 0.5],
	[1, 0.7, 0.28],
	[1, 1, 0.985],
	[0.17, 0.1, 0.2]
]
// A wound and a rim for each enemy. Each starts at a uniform offset of 256 bytes.
const PRINTS = 2 * ENEMIES

export type Print = {
	readonly amount: number
	readonly dark: number
	readonly kind: number
	readonly light: number
	readonly nth: number
	readonly pull: readonly number[]
	readonly rim: boolean
	readonly seed: number
	readonly width: number
}
type Flash = {readonly at: number; readonly event: WireEvent}

export class Prints {
	readonly list = Array.empty<Print>()
	private readonly hits = Array.empty<Flash>()
	private readonly point = new Vec()

	begin(events: readonly WireEvent[], wall: number) {
		this.list.length = 0
		for (const event of events) {
			if (event.n === 'hit' && event.target >= 0) this.hits[event.target] = {at: wall, event}
		}
	}
	add(
		one: Standing,
		options: {
			readonly calm: boolean
			readonly dt: number
			readonly ink: boolean
			readonly pen: Pen
			readonly red: boolean
			readonly sign: number
			readonly wall: number
		}
	) {
		if (!one.body.kind.foe) return
		const gone: number = one.ink
		if (gone >= 0.985) return
		if (gone > 0) this.sink(one, gone)
		if (gone >= 0.42) return
		const flash = this.hits[one.body.slot]
		if (
			!options.ink &&
			Predicate.isNotUndefined(flash) &&
			(flash.at === options.wall || options.wall - flash.at + options.dt / 2 < 0.035)
		) {
			this.flash(one.nth, flash.event, options.pen, {calm: options.calm})
		}
		if (options.sign === 0 && !options.red) return
		const red = options.sign === DYE.red
		const dye = options.sign === 0 ? DYE.red : options.sign
		const wide = red ? 5.4 : 4.6
		this.list[this.list.length] = {
			amount: 0,
			dark: dye,
			kind: red ? 4 : 0,
			light: dye,
			nth: one.nth,
			pull: [0, 0, 0, 0],
			rim: true,
			seed: (one.nth * 0.618) % 1,
			width: options.sign === 0 ? 3.4 : wide
		}
	}
	private flash(nth: number, event: WireEvent, pen: Pen, options: {readonly calm: boolean}) {
		const near = pen.forward.dot(this.point.put(event.x, event.y, event.z).add(pen.eye, -1)) < 3
		this.list[this.list.length] = {
			amount: 0,
			dark: DYE.ink,
			kind: 5,
			light: options.calm ? DYE.paper : DYE.white,
			nth,
			pull: [event.x, event.y, event.z, near || options.calm ? 0.5 : 0],
			rim: false,
			seed: (event.tick * 0.618) % 1,
			width: 0.03
		}
	}
	private sink(one: Standing, gone: number) {
		this.point.difference(one.body.rig.pelvis.at, one.body.place)
		this.list[this.list.length] = {
			amount: gone < 0.42 ? gone / 0.42 : (gone - 0.42) / 0.56,
			dark: gone < 0.42 ? DYE.ink : DYE.night,
			kind: gone < 0.42 ? 2 : 3,
			light: DYE.ink,
			nth: one.nth,
			pull: [one.at.x + this.point.x, one.at.y + one.body.ground.ride, one.at.z + this.point.z, 0],
			rim: false,
			seed: 0,
			width: gone < 0.42 ? 0.02 : 0
		}
	}
}

export const makePrints = Effect.fnUntraced(function* (engine: Engine, drawn: Shader, prints: Prints) {
	const device: GPUDevice = engine.device
	const group = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {hasDynamicOffset: true}, visibility: GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT}
		]
	})
	const layout = device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, group]})
	function program(entryPoint: string, fragment: string, cullMode: GPUCullMode) {
		return Effect.promise(() =>
			device.createRenderPipelineAsync({
				depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: true, format: engine.glass.depthFormat},
				fragment: {...drawn.stage(fragment), targets: [{format: engine.glass.format}]},
				label: fragment,
				layout,
				primitive: {cullMode},
				vertex: {...drawn.stage(entryPoint), buffers: SKIN_BUFFERS}
			})
		)
	}
	const [flat, rim] = yield* Effect.all([program('flat_', 'flatInk', 'back'), program('rim', 'rimInk', 'front')], {
		concurrency: 'unbounded'
	})
	const words = new Float32Array(PRINTS * 64)
	const buffer = device.createBuffer({
		label: Held.Effect,
		size: words.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	const uniforms = device.createBindGroup({entries: [{binding: 0, resource: {buffer, size: 64}}], layout: group})
	return (pass: GPURenderPassEncoder) => {
		if (Array.isArrayEmpty(prints.list)) return
		const jobs = Array.take(prints.list, PRINTS)
		Array.forEach(jobs, (job, i) => {
			words.set(COLOURS[job.light] ?? [], i * 64)
			words.set(COLOURS[job.dark] ?? [], i * 64 + 4)
			words.set(job.pull, i * 64 + 8)
			words.set([job.kind, job.amount, job.seed, job.width], i * 64 + 12)
		})
		device.queue.writeBuffer(buffer, 0, words, 0, Number.decrement(jobs.length) * 64 + 16)
		Array.forEach(jobs, (job, i) => {
			Option.map(engine.cast.read(job.nth), slot => {
				// The solid warning paint must not put a veiled body back across the lens.
				if (!slot.inView || slot.fading || Predicate.isUndefined(slot.batch)) return
				pass.setPipeline(job.rim ? rim : flat)
				pass.setBindGroup(1, uniforms, [i * 256])
				pass.setVertexBuffer(0, slot.batch.out, slot.offset)
				pass.setIndexBuffer(slot.geometry.cut.index, 'uint16')
				pass.drawIndexed(slot.geometry.cut.corners)
			})
		})
	}
})
