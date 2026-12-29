// What the eye may see is listed for a slightly wider lens and a small way round the eye, and drawn from those lists until
// the picture leaves them. Three parts take turns, so that no single picture pays for all: the image of the solid walls,
// the pieces of the blocks, and the strokes with the ground.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

import {Mask} from './mask.ts'
import type {BlockModel} from './pack.ts'
import type {ResidentSlot} from './streams.ts'
import {apart, dot} from './triple.ts'

import {f32, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Metres and radians that lists hold at least, and at most when the eye is fast.
const TRAVEL = {least: 0.13, most: 0.6} as const
const TURN = {least: 0.052, most: 0.2} as const
// Pictures that lists are to last.
const LASTS = 4
// Limit lens drift within a list to about 0.25% in projected size at the player camera's narrowest angle.
const LENS = 0.002
// The walls, the blocks and the strokes.
const PARTS = 3
// Pictures after which the pieces of the blocks are listed anew for what flies or walks into view by itself.
const AGE = 30
// Metres the mirror's floor or the lens may sink.
const SINK = 0.02
// Whether the mirror's floor lies level, and how low it is.
const LEVEL = 157
const FLOOR = 159

export type View = {
	readonly angle: number
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly aspect: number
	// Something opened before the eye.
	readonly door: boolean
	readonly eye: Vec3
	readonly frame: Float32Array
	readonly height: number
	readonly revision: number
	readonly sink: number
	readonly view: Float32Array
	// The pieces of the blocks are listed anew in any case.
	readonly works: boolean
}

export type Way = {readonly forward: Vec3; readonly right: Vec3}

// Openings, rain, and whether all is ink: each draws other lists.
function statusOf(frame: Float32Array) {
	return (
		f32(frame, 55) * 8 +
		(f32(frame, 57) > 0 ? 4 : 0) +
		(f32(frame, 56) <= 0 ? 2 : 0) +
		(f32(frame, LEVEL) > 0.9999 ? 1 : 0)
	)
}

// Radians between two directions, both one long.
function turned(a: Vec3, b: Vec3) {
	return Math.sqrt(larger(0, 2 * (1 - dot(a, b))))
}

// By how much a side of the lens shrinks on the glass when it opens by some radians.
function widen(scale: number, turn: number) {
	return larger(0.2, (1 - turn / scale) / (1 + turn * scale))
}

// The eye that one part's lists were made for, and what of the world stays inside them.
export class Reach {
	eye: Vec3 = [0, 0, 0]
	readonly wide = new Float32Array(16)
	// Metres that the eye may go.
	travel: number = TRAVEL.least
	private angle = 0
	private kx = 0
	private ky = 0
	private floor = 0
	private sink = 0
	private turn: number = TURN.least
	private used = 0
	private way: Way = {forward: [0, 0, 0], right: [0, 0, 0]}

	// How much of it is used up, above 1 when it has to be made anew.
	private share(next: View, way: Way) {
		// Sprint, dash and grapple ease the FOV on every picture. Charge each list
		// from its own last build, not the previous frame. The full vertical change
		// bounds the change of either half-angle at our camera angles, even folded.
		const lens = Math.abs(next.angle - this.angle)
		const turn = larger(turned(way.forward, this.way.forward), turned(way.right, this.way.right))
		return larger(
			larger(apart(next.eye, this.eye) / this.travel, larger(lens / LENS, (turn + lens) / this.turn)),
			larger(Math.abs(this.sink - next.sink), Math.abs(this.floor - f32(next.frame, FLOOR))) / SINK
		)
	}

	// Pictures that it still lasts at this pace, below 0 when it is out.
	lasts(next: View, way: Way) {
		const used = this.share(next, way)
		const pace = used - this.used
		this.used = used
		if (used > 1) return -1
		return pace > 0 ? (1 - used) / pace : Infinity
	}

	take(next: View, way: Way, pace: {readonly travel: number; readonly turn: number}) {
		this.angle = next.angle
		this.eye = next.eye
		this.way = way
		this.travel = smaller(TRAVEL.most, larger(TRAVEL.least, pace.travel * LASTS))
		this.turn = smaller(TURN.most, larger(TURN.least, pace.turn * LASTS))
		this.sink = next.sink
		this.floor = f32(next.frame, FLOOR)
		this.used = 0
		const wx = widen(Math.hypot(f32(next.view, 0), f32(next.view, 8)), this.turn)
		const wy = widen(Math.hypot(f32(next.view, 1), f32(next.view, 5), f32(next.view, 9)), this.turn)
		this.wide.set(next.view)
		for (const i of [0, 4, 8, 12]) {
			this.wide[i] = f32(next.view, i) * wx
			this.wide[Number.increment(i)] = f32(next.view, Number.increment(i)) * wy
		}
		this.kx = 1.02 * Math.hypot(1, f32(this.wide, 0), f32(this.wide, 8))
		this.ky = 1.02 * Math.hypot(1, f32(this.wide, 1), f32(this.wide, 5), f32(this.wide, 9))
	}

	// Whether a ball, from this eye, can enter the picture before it is made anew.
	sees(x: number, y: number, z: number, r: number) {
		const radius = r + this.travel
		const depth = f32(this.wide, 3) * x + f32(this.wide, 7) * y + f32(this.wide, 11) * z
		return (
			depth + radius > 0.1 &&
			Math.abs(f32(this.wide, 0) * x + f32(this.wide, 8) * z) < depth + this.kx * radius &&
			Math.abs(f32(this.wide, 1) * x + f32(this.wide, 5) * y + f32(this.wide, 9) * z) < depth + this.ky * radius
		)
	}
}

export class Lists {
	readonly blocks = new Reach()
	readonly mask: Mask
	readonly strokes = new Reach()
	private age = 0
	private aspect = 0
	private height = 0
	private last: {readonly eye: Vec3; readonly way: Way} = {eye: [0, 0, 0], way: {forward: [0, 0, 0], right: [0, 0, 0]}}
	private revision = -1
	private status = -1
	private readonly walls = new Reach()

	constructor(models: readonly BlockModel[]) {
		this.mask = new Mask(models)
	}

	// Whether nothing of it holds.
	private changed(next: View) {
		const status = statusOf(next.frame)
		const changed =
			next.door ||
			next.revision !== this.revision ||
			this.aspect !== next.aspect ||
			this.height !== next.height ||
			this.status !== status
		this.revision = next.revision
		this.aspect = next.aspect
		this.height = next.height
		this.status = status
		return changed
	}

	// Which parts are to be listed anew for this picture: all that are out, or else the one that would be next.
	refresh(next: View) {
		const x = f32(next.view, 0)
		const z = f32(next.view, 8)
		const h = Math.hypot(x, z)
		const way: Way = {forward: [f32(next.view, 3), f32(next.view, 7), f32(next.view, 11)], right: [x / h, 0, z / h]}
		const pace = {
			travel: apart(next.eye, this.last.eye),
			turn: larger(turned(way.forward, this.last.way.forward), turned(way.right, this.last.way.right))
		}
		this.last = {eye: next.eye, way}
		const all = this.changed(next)
		const left = {
			blocks: next.works || this.age >= AGE ? -1 : this.blocks.lasts(next, way),
			strokes: this.strokes.lasts(next, way),
			walls: this.walls.lasts(next, way)
		}
		const least = smaller(left.walls, smaller(left.blocks, left.strokes))
		// One at a time, as long as each gets its turn before it is out.
		const early = least >= 0 && least < PARTS
		const walls = all || left.walls < 0 || (early && left.walls === least)
		if (walls) {
			this.walls.take(next, way, pace)
			this.build(next)
		}
		const blocks = all || left.blocks < 0 || (early && !walls && left.blocks === least)
		const lists = {blocks, strokes: all || left.strokes < 0 || (early && !walls && !blocks)}
		this.age = blocks ? 0 : Number.increment(this.age)
		if (blocks) this.blocks.take(next, way, pace)
		if (lists.strokes) this.strokes.take(next, way, pace)
		this.mask.look(next.eye, 0)
		return lists
	}

	private build(next: View) {
		const walls = pipe(
			next.areas,
			MutableHashMap.values,
			Array.fromIterable,
			Array.flatMap(area => Array.map(Option.toArray(area.block), b => ({origin: area.origin, walls: b.regions.walls})))
		)
		this.mask.begin(walls, next.revision, this.walls.wide, next.eye, next.frame)
	}
}
