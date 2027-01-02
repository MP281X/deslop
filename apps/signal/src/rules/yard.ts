// A mason who sets single things down on open ground, each with the box a body meets there.
import {Number, Schema, Struct} from 'effect'

import {Facing, Mason} from './mason.ts'
import type {Mark, PartName, Stamp} from './mason.ts'
import {forRange} from './math.ts'
import {THINGS} from './rooms.ts'

const BAY = 2.8
const MEASURE = {altar_niche: [1.6, 2.4, 0.6], basin: [1.8, 0.95, 1.8], statue: [1.2, 3.1, 1.2]} as const
const GOODS = ['crates', 'barrels', 'sacks', 'vats', 'rack', 'cupboard', 'anvil', 'table'] as const

export type ImageName = typeof ImageName.Type
const ImageName = Schema.Literals(['altar_niche', 'basin', 'statue'])
export const IMAGES: readonly [ImageName, ...ImageName[]] = ['statue', 'altar_niche', 'basin', 'statue']

export function footprint(facing: Facing, size: Stamp['size']) {
	return facing === Facing.Up || facing === Facing.Down
		? ([size[0] / 2, size[2] / 2] as const)
		: ([size[2] / 2, size[0] / 2] as const)
}

export class Yard extends Mason {
	override outdoors = true
	underCover(build: () => void) {
		this.outdoors = false
		build()
		this.outdoors = true
	}
	// By its half sizes round a middle.
	box(at: Mark, half: readonly [u: number, v: number], level: readonly [low: number, high: number], name = 'wall') {
		this.solid(
			{u0: at.u - half[0], u1: at.u + half[0], v0: at.v - half[1], v1: at.v + half[1], y0: level[0], y1: level[1]},
			name
		)
	}
	// Only shafts must touch ground. The rest of the curve spans air.
	pillar(at: Mark, half: readonly [number, number], level: readonly [number, number]) {
		this.box(at, half, level)
	}
	// A court or a paved street comes with a surveyed floor. On
	// open land the bank must first find a seat under the whole base.
	readonly footing: (
		at: Mark & {readonly y: number},
		facing: Facing,
		size: Stamp['size'],
		options: {readonly passage: boolean}
	) => number = Struct.get('y')
	thing(part: PartName, spot: Mark & {readonly y: number}, facing: Facing, size: Stamp['size']) {
		const at = {...spot, y: this.footing(spot, facing, size, {passage: false})}
		this.put(part, at, facing, size)
		this.box(at, footprint(facing, size), [at.y - 0.6, at.y + size[1]], part)
	}
	// On a surveyed floor the mason already knows where the rubble ends.
	embed(part: PartName, at: Mark & {readonly y: number}, facing: Facing, size: Stamp['size']) {
		this.put(part, at, facing, size)
	}
	// Goods that were set down: never twice the same in a row of places.
	goods(at: Mark & {readonly y: number}, facing: Facing) {
		const part = this.pick(GOODS)
		this.thing(part, at, facing, THINGS[part])
	}
	// What is prayed to beside a road.
	image(part: ImageName, at: Mark & {readonly y: number}, size: number) {
		const [wide, tall, deep] = MEASURE[part]
		this.thing(part, at, Facing.Down, [wide * size, tall * size, deep * size])
	}
	// Open bays in a row, by their numbers from the middle.
	arcade(middle: Mark, facing: Facing, level: number, bays: readonly number[]) {
		const way =
			facing === Facing.Up || facing === Facing.Down
				? ({beam: [BAY / 2, 0.33], jamb: [0.2, 0.33], u: 1, v: 0} as const)
				: ({beam: [0.33, BAY / 2], jamb: [0.33, 0.2], u: 0, v: 1} as const)
		function shifted(from: Mark, by: number) {
			return {u: from.u + by * way.u, v: from.v + by * way.v}
		}
		for (const k of bays) {
			const at = shifted(middle, k * BAY)
			const y = this.footing({...at, y: level}, facing, [BAY, 4.2, 0.98], {passage: true})
			this.put(this.roll() < 0.35 ? 'cloister_ivy' : 'cloister', {...at, y}, facing, [BAY, 4.2, 0.7])
			for (const side of [-1.2, 1.2]) {
				this.box(shifted(at, side), way.jamb, [y - 0.6, y + 3.2])
			}
			this.box(at, way.beam, [y + 3.1, y + 4.1], 'perch')
		}
	}
	// Half a vault on each hand of `u` = 0; where one has fallen the sky comes in.
	ribs(v: number, y: number, hands: readonly number[]) {
		for (const hand of hands) {
			this.put('vault_rib', {u: hand * -3, v, y: y - 0.1}, hand === 1 ? Facing.Up : Facing.Down, [6, 6.5, 0.8])
			this.pillar({u: hand * -5.61, v}, [0.39, 0.4], [y - 2.1, y + 2.8])
			this.box({u: hand * -4.9, v}, [0.5, 0.31], [y + 2.8, y + 4.6])
			this.box({u: hand * -3.4, v}, [1.1, 0.31], [y + 4.4, y + 5.9])
			this.box({u: hand * -1.2, v}, [1.2, 0.31], [y + 5.4, y + 6.4], 'perch')
		}
	}
	// The pier of a watercourse, by its foot: nine metres to its head.
	stump(at: Mark, foot: number) {
		this.embed('stump', {...at, y: foot}, Facing.Down, [2.6, 9.4, 3.2])
		this.box(at, [1.15, 1.45], [foot, foot + 7.8], 'pier')
		this.box(at, [1.3, 1.6], [foot + 7.8, foot + 9.1], 'stump')
	}
	// One that lies where it fell.
	fallen(at: Mark, level: number, facing: Facing = Facing.Down) {
		const y = this.footing({...at, y: level}, facing, [5, 1.6, 1.6], {passage: false})
		this.put('fallen', {...at, y}, facing, [5, 1.6, 1.6])
		this.box(at, facing === Facing.Down ? [2.4, 0.6] : [0.6, 2.4], [y - 0.6, y + 1.2], 'fallen')
	}
	mast(at: Mark, level: number, sunk = 0) {
		const y = this.footing({...at, y: level}, Facing.Down, [1.4, 11, 1.4], {passage: false})
		this.put('mast', {...at, y}, Facing.Down, [1.4, 11 - sunk, 1.4])
		this.box(at, [0.5, 0.5], [y - 0.8, y + 2], 'mast')
	}
	stall(at: Mark, facing: Facing, level: number) {
		const y = this.footing({...at, y: level}, facing, [2.8, 2.6, 2], {passage: false})
		this.put('stall', {...at, y}, facing, [2.8, 2.6, 2])
		const half = facing === Facing.Down ? ([1.35, 0.95] as const) : ([0.95, 1.35] as const)
		this.box(at, half, [y - 0.4, Number.increment(y)], 'counter')
		this.box(at, half, [y + 2.05, y + 2.55], 'awning')
	}
	// Stones that let the snow slide over: open to the front.
	shelter(at: Mark, level: number) {
		const y = this.footing({...at, y: level}, Facing.Down, [5.6, 3.6, 4.4], {passage: true})
		this.put('shelter', {...at, y}, Facing.Down, [5.6, 3.6, 4.4])
		forRange(0, 5, k => {
			const v = at.v + 2.2 - (k + 0.5) * 0.88
			const top = y + 0.34 + (3.26 * Number.increment(k)) / 5
			this.solid(
				{u0: at.u - 2.8, u1: at.u + 2.8, v0: v - 0.44, v1: v + 0.44, y0: k === 0 ? y - 0.6 : top - 0.95, y1: top},
				'roof',
				{stand: false}
			)
			for (const side of [-2.5, 2.5]) this.box({u: at.u + side, v}, [0.3, 0.44], [y - 0.6, top])
		})
	}
	horn(at: Mark, level: number) {
		const y = this.footing({...at, y: level}, Facing.Down, [1.6, 5.2, 1.6], {passage: false})
		this.put('horn_post', {...at, y}, Facing.Down, [1.6, 5.2, 1.6])
		this.box(at, [0.3, 0.3], [y - 0.6, y + 4.4], 'mast')
	}
}
