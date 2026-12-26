// What drawn things are made of. Six flat tones: ink, shade, body, light, hot, core. A tone takes the floor's colour and the place's light, unless its share says how much of a colour of its own it keeps.
import {Array, Function, Number, Option, Record, Schema, pipe} from 'effect'

import file from './colours.json' with {type: 'json'}

import {forRange} from '#rules/math.ts'
import type {Drawing} from '#stage/drawing.ts'

const TONES = ['ink', 'shade', 'body', 'light', 'hot', 'core']
const GRAIN = 128
const NO_TONE = ['0x000000', 1] as const

export type Stuff = typeof Stuff.Type
// Their order is the order of the palette.
export const Stuff = Schema.Literals([
	'dust',
	'stone',
	'fire',
	'water',
	'wood',
	'soot',
	'fog',
	'steel',
	'loaded',
	'red',
	'bronze',
	'sand',
	'molten',
	'mark',
	'white',
	'smoke',
	'clash',
	'shade',
	'air'
])
const Tones = Schema.Record(Schema.String, Schema.Tuple([Schema.String, Schema.Finite]))
class World extends Schema.Class<World, {readonly brand: unique symbol}>('Brush/World')({
	all: Tones,
	stuffs: Schema.Record(Schema.String, Tones)
}) {}
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, not something that arrives.
const COLOURS = Schema.decodeUnknownSync(Schema.Struct({base: Tones, foundry: World, garden: World, harbour: World}))(
	file
)

// Where a stuff's tones begin in the palette, counted in stuffs.
export function stuffAt(stuff: Stuff) {
	return pipe(
		Stuff.literals,
		Array.findFirstIndex(one => one === stuff),
		Option.getOrElse(Function.constant(0))
	)
}

// The tones of everything in a world, four bytes each, one stuff after the other.
export function paletteOf(hand: Drawing['hand']) {
	const world = COLOURS[hand]
	const pixels = pipe(
		Stuff.literals,
		Array.flatMap(stuff => {
			const own = pipe(
				world.stuffs,
				Record.get(stuff),
				Option.getOrElse(Record.empty<string, (typeof Tones.Type)[string]>)
			)
			const tones = {...COLOURS.base, ...world.all, ...own}
			return Array.map(TONES, name => tones[name] ?? NO_TONE)
		}),
		Array.flatMap(tone => {
			const colour = Option.getOrElse(Number.parse(tone[0]), Function.constant(0))
			return [Math.floor(colour / 65_536), Math.floor(colour / 256) % 256, colour % 256, Math.floor(tone[1] * 255)]
		})
	)
	return {height: 1, pixels: Uint8Array.from(pixels), width: pixels.length / 4}
}

// Random numbers in a repeating net, smooth in between.
class Net {
	private readonly high: number
	private readonly values: Float32Array
	private readonly wide: number

	constructor(wide: number, high: number, next: () => number) {
		this.wide = wide
		this.high = high
		this.values = Float32Array.from({length: wide * high}, next)
	}

	private corner(x: number, y: number) {
		return this.values[(y % this.high) * this.wide + (x % this.wide)] ?? 0
	}

	valueAt(x: number, y: number) {
		const u = (x / GRAIN) * this.wide
		const v = (y / GRAIN) * this.high
		const i = Math.floor(u)
		const j = Math.floor(v)
		const across = (u - i) * (u - i) * (3 - 2 * (u - i))
		const down = (v - j) * (v - j) * (3 - 2 * (v - j))
		const top = this.corner(i, j) * (1 - across) + this.corner(Number.increment(i), j) * across
		const low =
			this.corner(i, Number.increment(j)) * (1 - across) +
			this.corner(Number.increment(i), Number.increment(j)) * across
		return top * (1 - down) + low * down
	}
}

export class Dice {
	private last: number

	constructor(seed: number) {
		this.last = seed
	}

	readonly next = () => {
		this.last = (this.last * 16_807) % 2_147_483_647
		return this.last / 2_147_483_647
	}
}

// Brush grain that tiles: red, green and blue are blotches, alpha long bristles. In 32 steps, as it was first drawn.
export function brushGrain() {
	const dice = new Dice(7)
	const blotches = Array.makeBy(3, () => [
		{net: new Net(6, 6, dice.next), share: 0.5},
		{net: new Net(13, 13, dice.next), share: 0.3},
		{net: new Net(31, 31, dice.next), share: 0.2}
	])
	const bristles = [
		{net: new Net(3, 40, dice.next), share: 0.6},
		{net: new Net(7, 64, dice.next), share: 0.4}
	]
	const channels = [...blotches, bristles]
	const pixels = new Uint8Array(GRAIN * GRAIN * 4)
	forRange(0, GRAIN * GRAIN, i => {
		forRange(0, 4, k => {
			const sum = pipe(
				Array.get(channels, k),
				Option.getOrElse(() => bristles),
				Array.map(one => one.net.valueAt(i % GRAIN, Math.floor(i / GRAIN)) * one.share),
				Number.sumAll
			)
			pixels[i * 4 + k] = Number.min(255, Math.floor(Math.floor(255 * sum) / 8 + 0.5) * 8)
		})
	})
	return {height: GRAIN, pixels, width: GRAIN}
}
