// Fixed slots for street marks. Only a change to the live set rebuilds the index stream; the whole street takes one
// draw, even with 24 marks.
import {Array, Effect, Number, Option, Predicate, pipe} from 'effect'

import type {FightEffect, Picture} from './effect.ts'
import ground from './ground.wgsl?raw'
import {makeLayer} from './layer.ts'
import {EACH, Press} from './press.ts'
import {Surface} from './surface.ts'
import {STAIN, VALUES, beat} from './values.ts'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'
import type {Terrain} from '#render/faces.ts'
import {Shader} from '#render/shader.ts'
import {forRange, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const SLOTS = 24
// The colours the ground is painted in, before the slots, in the order ground.wgsl names them.
const COLOURS = ['paper', 'rim', 'ink', 'blood', 'metal', 'spark', 'lane', 'hot', 'cool', 'stance'] as const
const HEAD = COLOURS.length * 4
const ORDER = Array.range(0, Number.decrement(SLOTS))
const DOWN = new Vec(0, -1, 0)

export type Stamp = {
	readonly bend: number
	readonly deep: number
	readonly grows: number
	readonly kind: number
	readonly life: number
	readonly long: number
	readonly strength: number
	readonly wait: number
	readonly wide: number
}

export class Place {
	readonly start: number
	count = 0
	age = 0
	active = false
	dirty = false
	// How far it has come, for one that is told; else it grows by itself.
	grown = -1
	stamp: Stamp = VALUES.marks.pool
	constructor(start: number) {
		this.start = start
	}
	grow(size: number) {
		this.grown = size
	}
	close() {
		this.age = this.stamp.life
	}
	// Whether it came or went.
	step(dt: number) {
		this.age += dt
		const was: boolean = this.active
		this.active = this.age >= 0 && this.age < this.stamp.life
		if (this.age >= this.stamp.life) this.count = 0
		return this.active !== was
	}
	get size() {
		if (this.grown >= 0) return this.grown
		return this.stamp.grows > 0 ? smaller(1, 0.35 + beat(this.age) / VALUES.beat / this.stamp.grows) : 1
	}
}

export class Ground implements FightEffect {
	readonly surface: Surface
	readonly press = new Press(SLOTS)
	readonly words = new Float32Array(HEAD + SLOTS * 8)
	readonly indices = new Uint16Array(SLOTS * EACH)
	readonly slots = Array.makeBy(SLOTS, i => new Place(i * EACH))
	size = 0
	changed = false
	private next = 0
	private seed = 0
	constructor(terrain: Terrain) {
		this.surface = new Surface(terrain)
	}
	// The oldest that is not a pool somebody still lies in.
	private choose() {
		return pipe(
			ORDER,
			Array.findFirst(nth => {
				const slot = this.slots[(this.next + nth) % SLOTS]
				return slot?.stamp.kind !== STAIN.pool || slot.count === 0
			}),
			Option.map(nth => (this.next + nth) % SLOTS)
		)
	}

	// On what is under a point, at most three metres down.
	drop(from: Vec, way: Vec, stamp: Stamp) {
		return this.surface.ray(from, DOWN, 3) ? this.lay(way, stamp) : Option.none<Place>()
	}
	// Where the surface was last found.
	lay(way: Vec, stamp: Stamp) {
		return Option.flatMap(this.choose(), i => {
			this.next = Number.increment(i)
			const slot = this.slots[i]
			if (Predicate.isUndefined(slot)) return Option.none<Place>()
			slot.count = this.press.clip(i, this.surface, way, stamp)
			this.changed = true
			if (slot.count === 0) return Option.none<Place>()
			slot.age = -stamp.wait
			slot.stamp = stamp
			slot.grown = -1
			slot.dirty = true
			this.seed = Number.increment(this.seed)
			this.words.set(
				[stamp.kind, 1, (this.seed * 0.618) % 1, 0, stamp.long, stamp.wide, stamp.strength, stamp.bend],
				HEAD + i * 8
			)
			return Option.some(slot)
		})
	}

	// After everything that lays marks: they age, and the index stream follows the live ones.
	draw(frame: Picture) {
		forRange(0, SLOTS, i => {
			const slot = this.slots[i]
			if (Predicate.isUndefined(slot) || slot.count === 0) return
			if (slot.step(frame.seconds)) this.changed = true
			this.words[HEAD + Number.increment(i * 8)] = slot.active ? slot.age / slot.stamp.life : 1
			this.words[HEAD + i * 8 + 3] = slot.size
		})
		if (this.changed) this.index()
	}
	private index() {
		this.size = 0
		for (const slot of this.slots) {
			if (slot.active && slot.count > 0) {
				forRange(0, slot.count, i => {
					this.indices[this.size + i] = slot.start + i
				})
				this.size += slot.count
			}
		}
	}
	uploaded() {
		this.changed = false
	}
}

export const makeGround = Effect.fnUntraced(function* (engine: Engine, marks: Ground) {
	const queue: GPUQueue = engine.device.queue
	const layer = yield* makeLayer(engine, {
		blend: {alpha: {dstFactor: 'one', srcFactor: 'zero'}, color: {dstFactor: 'src-alpha', srcFactor: 'one'}},
		drawn: new Shader(engine.device, 'Street marks', common + ground),
		fragment: 'pressed',
		indices: marks.indices,
		label: 'Street marks',
		layout: {
			arrayStride: 20,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'float32x2', offset: 12, shaderLocation: 1}
			]
		},
		vertex: 'decal',
		vertices: marks.press.vertices,
		words: marks.words
	})
	return (pass: GPURenderPassEncoder) => {
		if (marks.size === 0) return
		if (marks.changed) {
			for (const slot of Array.filter(marks.slots, one => one.dirty && one.count > 0)) {
				queue.writeBuffer(layer.vertices, slot.start * 20, marks.press.vertices, slot.start * 5, slot.count * 5)
				slot.dirty = false
			}
			queue.writeBuffer(layer.indices, 0, marks.indices, 0, marks.size + (marks.size % 2))
			marks.uploaded()
		}
		Array.forEach(COLOURS, (name, nth) => {
			marks.words.set(VALUES.ground[name], nth * 4)
		})
		layer.draw(pass, marks.size)
	}
})
