import {Array, Effect, Number, Option, Predicate} from 'effect'

import type {FightEffect, Kit, Picture} from './effect.ts'
// The figure itself in flat ink: struck, warning, or going into its pool. It reuses the skin of this picture; the pool
// still needs it when he has left the painted and shadow passes.
import {hold} from './layer.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES} from './values.ts'
import type {Warnings} from './warnings.ts'
import type {World} from './world.ts'

import type {Standing} from '#hands/subject.ts'
import {SKIN_BUFFERS} from '#render/cast.ts'
import type {Engine} from '#render/engine.ts'
import type {Shader} from '#render/shader.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Vec} from '#rules/vector.ts'
import {ENEMIES} from '#rules/wire.ts'

// What strokes.wgsl can do to it, besides its rim.
const PRINT = {creeps: 2, flash: 5, melts: 3} as const
const NOWHERE = [0, 0, 0, 0] as const
// A wound and a rim for each enemy. Each starts at a uniform offset of 256 bytes.
const PRINTS = 2 * ENEMIES

const SINK = VALUES.prints.sink
const FLASH = VALUES.prints.flash
const RIM = VALUES.prints.rim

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

export class Prints implements FightEffect {
	readonly list = Array.empty<Print>()
	private readonly hits = Array.empty<Flash>()
	private readonly pen: Pen
	private readonly point = new Vec()
	private readonly warnings: Warnings
	private readonly world: World
	constructor(kit: Kit) {
		this.pen = kit.pen
		this.warnings = kit.warnings
		this.world = kit.world
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n === 'hit' && event.target >= 0) this.hits[event.target] = {at: frame.wall, event}
	}
	draw(frame: Picture) {
		this.list.length = 0
		for (const one of frame.standing) {
			if (one.body.kind.foe && one.ink < SINK.gone) {
				if (one.ink > 0) this.sink(one)
				if (one.ink < SINK.creeps) {
					this.flash(one, frame)
					this.rim(one)
				}
			}
		}
	}
	private flash(one: Standing, frame: Picture) {
		const hit = this.hits[one.body.slot]
		if (this.world.active || Predicate.isUndefined(hit)) return
		if (hit.at !== frame.wall && frame.wall - hit.at + frame.seconds / 2 >= FLASH.lasts) return
		const isNear =
			this.pen.forward.dot(this.point.put(hit.event.x, hit.event.y, hit.event.z).add(this.pen.eye, -1)) < FLASH.near
		this.list[this.list.length] = {
			amount: 0,
			dark: DYE.ink,
			kind: PRINT.flash,
			light: frame.calm ? DYE.paper : DYE.white,
			nth: one.nth,
			pull: [hit.event.x, hit.event.y, hit.event.z, isNear || frame.calm ? FLASH.veil : 0],
			rim: false,
			seed: (hit.event.tick * 0.618) % 1,
			width: FLASH.width
		}
	}
	private rim(one: Standing) {
		if (this.warnings.of(one.body).dye === 0 && !this.world.redFor(one.body.slot)) return
		const warns = this.warnings.of(one.body).dye === DYE.red ? RIM.red : RIM.white
		const light = this.warnings.of(one.body).dye === 0 ? DYE.red : this.warnings.of(one.body).dye
		this.list[this.list.length] = {
			amount: 0,
			dark: light,
			kind: 0,
			light,
			nth: one.nth,
			pull: NOWHERE,
			rim: true,
			seed: (one.nth * 0.618) % 1,
			width: this.warnings.of(one.body).dye === 0 ? RIM.ink : warns
		}
	}
	private sink(one: Standing) {
		const isWhole = one.ink < SINK.creeps
		this.point.difference(one.body.rig.pelvis.at, one.body.place)
		this.list[this.list.length] = {
			amount: isWhole ? one.ink / SINK.creeps : (one.ink - SINK.creeps) / (SINK.melts - SINK.creeps),
			dark: DYE.night,
			kind: isWhole ? PRINT.creeps : PRINT.melts,
			light: DYE.ink,
			nth: one.nth,
			pull: [one.at.x + this.point.x, one.at.y + one.body.ground.ride, one.at.z + this.point.z, 0],
			rim: false,
			seed: 0,
			width: isWhole ? SINK.width : 0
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
	const buffer = hold(device, words.byteLength, GPUBufferUsage.UNIFORM)
	const uniforms = device.createBindGroup({entries: [{binding: 0, resource: {buffer, size: 64}}], layout: group})
	return (pass: GPURenderPassEncoder) => {
		if (Array.isArrayEmpty(prints.list)) return
		const jobs = Array.take(prints.list, PRINTS)
		Array.forEach(jobs, (job, i) => {
			words.set(VALUES.dyes[job.light] ?? [], i * 64)
			words.set(VALUES.dyes[job.dark] ?? [], i * 64 + 4)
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
