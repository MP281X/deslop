// Every splash, spark and mark is a card on one instanced mesh; after it is written the graphics chip alone moves it and turns its drawings.
// The pool never grows: a new card takes the place of the oldest one on its level.
import {Array, Number, Option, Schema, pipe} from 'effect'

import {
	DynamicDrawUsage,
	Float32BufferAttribute,
	InstancedBufferGeometry,
	InstancedInterleavedBuffer,
	InterleavedBufferAttribute
} from 'three'

import file from './clips.json' with {type: 'json'}
import {Dice, stuffAt} from './colours.ts'
import type {Stuff} from './colours.ts'
import {NOWHERE, shineAt, spotAt} from './daylight.ts'
import type {Spot} from './daylight.ts'

import type {Ground} from '#rules/ground.ts'
import type {Vec3} from '#rules/math.ts'
import type {Drawing} from '#stage/drawing.ts'

// Numbers of one card in the buffer, and how many cards a level holds; they are drawn in this order.
const SIZE = 40
const LEVELS = {
	back: {count: 72, from: 40},
	bits: {count: 128, from: 208},
	floor: {count: 40, from: 0},
	mid: {count: 96, from: 112},
	top: {count: 40, from: 336}
}
const COUNT = 376
// How a card stands: to the eye, upright on the floor, flat on it, or along its flight.
const STANCES = {face: 0, floor: 2, fly: 3, stand: 1}
// What the shader reads a card's behaviour from.
const TRAITS = {
	backward: 8,
	hold: 32,
	keepUp: 512,
	lens: 4,
	loop: 2,
	quick: 16,
	// Its drawings go round for ever.
	roll: 2048,
	stain: 1024,
	still: 256,
	toLight: 128,
	tumble: 64
}

// What a card is unless something says otherwise.
const PLAIN: Behaviour = {
	along: [1, 0, 0],
	cools: 0,
	drag: 0,
	fall: 0,
	grow: 0,
	life: 0,
	near: 0.15,
	rate: 12,
	tint: [1, 1, 1],
	traits: [],
	turn: 0,
	velocity: [0, 0, 0],
	wait: 0,
	wind: 0
}

export type Level = typeof Level.Type
const Level = Schema.Literals(['back', 'bits', 'floor', 'mid', 'top'])

export type Stance = typeof Stance.Type
const Stance = Schema.Literals(['face', 'floor', 'fly', 'stand'])

export type Trait = typeof Trait.Type
const Trait = Schema.Literals([
	'backward',
	'hold',
	'keepUp',
	'lens',
	'loop',
	'quick',
	'roll',
	'stain',
	'still',
	'toLight',
	'tumble'
])

export type Clip = typeof Clip.Type
const Clip = Schema.Literals([
	'chip',
	'crack',
	'dash',
	'drop',
	'dry',
	'dust',
	'ember',
	'fan',
	'forge',
	'heavy',
	'land',
	'light',
	'loaded',
	'molten',
	'plate',
	'pool',
	'ring',
	'scuff',
	'slash',
	'soot',
	'sootmark',
	'spark',
	'splash',
	'splinter',
	'streak',
	'thrust',
	'wall',
	'wet',
	'wheel'
])
// The first drawing of each on the sheet, how many variants it has and how many drawings each of those.
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, not something that arrives.
export const CLIPS = Schema.decodeUnknownSync(Schema.Record(Clip, Schema.Tuple([Schema.Int, Schema.Int, Schema.Int])))(
	file
)

// How a card behaves.
export type Behaviour = {
	// Which way its drawing points.
	readonly along: Vec3
	// How fast its hot tones go out.
	readonly cools: number
	readonly drag: number
	readonly fall: number
	readonly grow: number
	// Seconds; as long as its drawings last if it is 0.
	readonly life: number
	// Metres it is drawn nearer than it lies.
	readonly near: number
	// Drawings in a second.
	readonly rate: number
	readonly tint: Vec3
	readonly traits: readonly Trait[]
	readonly turn: number
	readonly velocity: Vec3
	readonly wait: number
	readonly wind: number
}

export type Card = Behaviour & {
	readonly at: Vec3
	readonly base: number
	readonly first: number
	readonly flip: number
	readonly floor: number
	readonly frames: number
	readonly kinds: number
	readonly level: Level
	readonly size: number
	readonly stance: Stance
	readonly stuff: Stuff
}

export class Cards {
	readonly geometry = new InstancedBufferGeometry()
	// Seconds of its own time; slow motion slows it, a hit-stop does not.
	time = 0
	private readonly buffer = new InstancedInterleavedBuffer(new Float32Array(COUNT * SIZE), SIZE, 1)
	private readonly dice = new Dice(11)
	private readonly drawing: Drawing
	private readonly ground: Ground
	private readonly isKept = new Uint8Array(COUNT)
	private readonly next = {back: 0, bits: 0, floor: 0, mid: 0, top: 0}
	// The spot the last thing happened on.
	private shine
	private spot: Spot = {hasFloor: true, surface: 'stone', y: 0}

	constructor(drawing: Drawing, ground: Ground) {
		this.drawing = drawing
		this.ground = ground
		this.shine = shineAt(drawing.uniforms, 0, 0)
		const corners = Array.flatMap(Array.range(0, 3), row => [0, row / 3, 0, 1, row / 3, 0])
		const triangles = Array.flatMap(Array.range(0, 2), row => {
			const at = row * 2
			return [at, Number.increment(at), at + 2, Number.increment(at), at + 3, at + 2]
		})
		this.buffer.setUsage(DynamicDrawUsage)
		this.geometry.setAttribute('position', new Float32BufferAttribute(corners, 3))
		this.geometry.setIndex(triangles)
		this.geometry.instanceCount = COUNT
		Array.forEach(Array.fromIterable('ABCDEFGHIJ'), (letter, index) => {
			this.geometry.setAttribute(`a${letter}`, new InterleavedBufferAttribute(this.buffer, 4, index * 4))
		})
	}

	random() {
		return this.dice.next()
	}

	look(at: Vec3) {
		const spot = spotAt(this.ground, this.drawing.hand, at)
		// Past an edge things are still made of what was there last.
		this.spot = spot.hasFloor ? spot : {...spot, surface: this.spot.surface}
		this.shine = shineAt(this.drawing.uniforms, at[0], at[2])
		return {shine: this.shine, spot: this.spot}
	}

	// The floor under where a thrown thing comes down; far below when it goes over the edge.
	floorAt(x: number, y: number, z: number) {
		return spotAt(this.ground, this.drawing.hand, [x, y, z]).y
	}

	// A plain card; change what is special about it, then `send` it.
	card(level: Level, clip: Clip, stance: Stance, at: Vec3, size: number, stuff: Stuff) {
		const drawings = CLIPS[clip]
		const base = drawings[0]
		const kinds = drawings[1]
		const frames = drawings[2]
		const first = base + Math.floor(this.random() * kinds) * frames
		return {
			...PLAIN,
			at,
			base,
			first,
			flip: this.random() < 0.5 ? 1 : -1,
			floor: this.spot.hasFloor ? this.spot.y : NOWHERE,
			frames,
			kinds,
			level,
			size,
			stance,
			stuff
		} satisfies Card
	}

	private freeSlot(level: Level) {
		const count = LEVELS[level].count
		const from = LEVELS[level].from
		const start = this.next[level]
		const step = pipe(
			Array.range(0, Number.decrement(count)),
			Array.findFirst(i => this.isKept[from + ((start + i) % count)] === 0),
			Option.getOrElse(() => Number.decrement(count))
		)
		this.next[level] = Number.increment(start + step) % count
		return from + ((start + step) % count)
	}

	send(card: Card) {
		const slot = this.freeSlot(card.level)
		const isLooping = Array.contains(card.traits, 'loop')
		const frames = Array.contains(card.traits, 'quick') ? Number.max(1, Number.decrement(card.frames)) : card.frames
		this.buffer.array.set(
			[
				...card.at,
				this.time + card.wait,
				...card.velocity,
				card.life > 0 ? card.life : frames / card.rate,
				card.size,
				card.grow,
				card.turn,
				STANCES[card.stance],
				isLooping ? card.base : card.first,
				card.frames,
				card.rate,
				card.flip * (isLooping ? card.kinds : 1),
				...card.along,
				card.floor,
				...this.shine.colour,
				stuffAt(card.stuff),
				...this.shine.shade,
				this.random(),
				...card.tint,
				card.cools,
				...this.shine.way,
				card.fall,
				card.drag,
				card.wind,
				card.near,
				Number.sumAll(Array.map(card.traits, trait => TRAITS[trait]))
			],
			slot * SIZE
		)
		this.touch(slot)
		return slot
	}

	// A card that stays until it is dropped.
	keep(card: Card) {
		const slot = this.send(card)
		this.isKept[slot] = 1
		return slot
	}

	drop(slot: number) {
		this.isKept[slot] = 0
		this.buffer.array[slot * SIZE + 8] = 0
		this.touch(slot)
	}

	// Only what changed goes to the chip, and everything at once when nobody has drawn for long.
	private touch(slot: number) {
		if (this.buffer.updateRanges.length > COUNT) {
			this.buffer.clearUpdateRanges()
			this.buffer.addUpdateRange(0, COUNT * SIZE)
		} else {
			this.buffer.addUpdateRange(slot * SIZE, SIZE)
		}
		this.buffer.needsUpdate = true
	}
}
