// Parts and their collision in one hand. A plan is written in its own square frame, u along the street and v uphill, and
// comes out in the world.
import {Array, Schema} from 'effect'

import {exactAtan2} from './exact.ts'
import {forRange} from './math.ts'
import type {Solid} from './solid.ts'
import {makeBox} from './solid.ts'
import {scatter} from './watershed.ts'

export const PARTS = Schema.Literals([
	'wall_a',
	'wall_b',
	'window_a',
	'window_b',
	'door',
	'arcade',
	'loft_a',
	'loft_b',
	'ruin_a',
	'ruin_b',
	'quoin',
	'gable',
	'roof',
	'roof_broken',
	'hip',
	'dormer',
	'chimney',
	'parapet',
	'rail',
	'slab',
	'flight',
	'steps',
	'rampart',
	'rampart_b',
	'span',
	'pier',
	'crown',
	'wheel',
	'hoist',
	'awning',
	'hearth',
	'millstone',
	'table',
	'shelf',
	'barrels',
	'loom',
	'bed',
	'anvil',
	'sacks',
	'basin',
	'statue',
	'partition_door',
	'partition',
	'lattice',
	'post',
	'cupboard',
	'rack',
	'counter',
	'crates',
	'desk',
	'bench',
	'cauldron',
	'vats',
	'bookcase',
	'gear',
	'altar_niche',
	'candles',
	'loaves',
	'cloths',
	'cradle',
	'rug',
	'lamp',
	'herbs',
	'tapestry',
	'boards'
])
export type PartName = typeof PARTS.Type

// Which way the front of a part looks: uphill, back along the street, downhill, on along the street.
export const Facing = {Back: 1, Down: 2, On: 3, Up: 0} as const
export type Facing = (typeof Facing)[keyof typeof Facing]
const TURNS = [
	[1, 0],
	[0, 1],
	[-1, 0],
	[0, -1]
] as const

export type Stamp = {
	readonly at: readonly [x: number, y: number, z: number]
	readonly part: PartName
	readonly seed: number
	readonly size: readonly [width: number, height: number, depth: number]
	readonly turn: readonly [cos: number, sin: number]
}
export type Spot = {readonly u: number; readonly v: number; readonly y: number}
export type Block = {
	readonly u0: number
	readonly u1: number
	readonly v0: number
	readonly v1: number
	readonly y0: number
	readonly y1: number
}

// The uphill way decides the way along the street: both hands of the frame are the world's.
export class Frame {
	readonly angle: number
	readonly ux: number
	readonly uz: number
	readonly vx: number
	readonly vz: number
	readonly x: number
	readonly z: number
	constructor(at: {readonly x: number; readonly z: number}, uphill: {readonly x: number; readonly z: number}) {
		this.x = at.x
		this.z = at.z
		this.vx = uphill.x
		this.vz = uphill.z
		this.ux = uphill.z
		this.uz = -uphill.x
		this.angle = exactAtan2(this.uz, this.ux)
	}
	east(u: number, v: number) {
		return this.x + u * this.ux + v * this.vx
	}
	south(u: number, v: number) {
		return this.z + u * this.uz + v * this.vz
	}
	along(x: number, z: number) {
		return (x - this.x) * this.ux + (z - this.z) * this.uz
	}
	up(x: number, z: number) {
		return (x - this.x) * this.vx + (z - this.z) * this.vz
	}
}

export class Mason {
	readonly frame: Frame
	readonly solids = Array.empty<Solid>()
	readonly stamps = Array.empty<Stamp>()
	private throws = 0
	private readonly key: readonly [number, number, number]
	constructor(frame: Frame, key: readonly [number, number, number]) {
		this.frame = frame
		this.key = key
	}
	// One stream of throws per plan: the same place throws the same numbers on every machine.
	roll(low = 0, high = 1) {
		this.throws += 1
		return low + (high - low) * scatter(this.key[0], this.key[1], this.key[2] + this.throws * 7919)
	}
	pick<A>(options: readonly [A, ...A[]]) {
		return options[Math.floor(this.roll(0, options.length))] ?? options[0]
	}
	put(part: PartName, at: Spot, facing: Facing, size: Stamp['size']) {
		const [c, s] = TURNS[facing]
		const frame = this.frame
		this.stamps[this.stamps.length] = {
			at: [frame.east(at.u, at.v), at.y, frame.south(at.u, at.v)],
			part,
			seed: this.roll(),
			size,
			turn: [c * frame.ux + s * frame.vx, c * frame.uz + s * frame.vz]
		}
	}
	solid(block: Block, name: string, stand = true) {
		const u = (block.u0 + block.u1) / 2
		const v = (block.v0 + block.v1) / 2
		this.solids[this.solids.length] = makeBox({
			a: this.frame.angle,
			hx: (block.u1 - block.u0) / 2,
			hz: (block.v1 - block.v0) / 2,
			name,
			stand,
			x: this.frame.east(u, v),
			y0: block.y0,
			y1: block.y1,
			z: this.frame.south(u, v)
		})
	}
	// A deck is one solid under as many flagstones as it takes.
	deck(block: Block) {
		this.solid(block, 'slab')
		const n = Math.ceil((block.u1 - block.u0) / 3.2)
		const m = Math.ceil((block.v1 - block.v0) / 3.2)
		const width = (block.u1 - block.u0) / n
		const depth = (block.v1 - block.v0) / m
		forRange(0, n * m, k => {
			const u = block.u0 + ((k % n) + 0.5) * width
			const v = block.v0 + (Math.floor(k / n) + 0.5) * depth
			this.put('slab', {u, v, y: block.y0}, this.roll() < 0.5 ? Facing.Up : Facing.Down, [
				width,
				block.y1 - block.y0,
				depth
			])
		})
	}
}
