// The light in the Doorman's head. At half his life it is a hard torn burst for a moment, which throws his shadow long
// over the ground with the keyhole in it; from then on it burns until he dies.
import {Array, Number, Option, pipe} from 'effect'

import type {Picture} from './effects.ts'
import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {ActorPose} from '#render/cast.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import {clamp, f32, forRange, isFiniteNumber, larger, lerp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Seconds of the burst.
const BURST = 0.4
// The middle of his lock plate in the drawn body, in metres.
const MIDDLE = 4.16
// Height over it and half width, from the top: of the hole, and of the plate's rim.
const HOLE = [
	[0.385, 0.01],
	[0.354, 0.129],
	[0.248, 0.212],
	[0.11, 0.21],
	[0.011, 0.123],
	[-0.024, 0.086],
	[-0.18, 0.135],
	[-0.342, 0.186]
] as const
const PLATE = [
	[0.657, 0.05],
	[0.587, 0.27],
	[0.435, 0.466],
	[0.198, 0.549],
	[-0.046, 0.512],
	[-0.202, 0.367],
	[-0.494, 0.453]
] as const
// What of him throws a shadow, from joint to joint, and how wide it is at either.
const LIMBS = [
	{from: 11, to: 13, wide: [0.34, 0.24]},
	{from: 13, to: 15, wide: [0.24, 0.26]},
	{from: 5, to: 7, wide: [0.3, 0.2]},
	{from: 7, to: 9, wide: [0.2, 0.2]},
	{from: 12, to: 14, wide: [0.34, 0.24]},
	{from: 14, to: 16, wide: [0.24, 0.26]},
	{from: 6, to: 8, wide: [0.3, 0.2]},
	{from: 8, to: 10, wide: [0.2, 0.2]},
	{from: 0, to: 3, wide: [0.58, 0.72]},
	{from: 5, to: 6, wide: [0.28, 0.28]},
	{from: 3, to: 4, wide: [0.5, 0.4]}
] as const
const HEAD = 4
// Points along each part of the shadow.
const PULLS = 26

type Wide = {readonly at: Vec; readonly width: number}
type Ray = {readonly from: number; readonly to: number; readonly width: number}

// Between the widths of a row, eased, and never past those beside it.
function widthAt(row: readonly Wide[], nth: number, u: number) {
	const last = Number.decrement(row.length)
	const from = row[nth]?.width ?? 0
	const to = row[smaller(last, Number.increment(nth))]?.width ?? 0
	const before = row[larger(0, Number.decrement(nth))]?.width ?? 0
	const after = row[smaller(last, nth + 2)]?.width ?? 0
	const bent = u * (2 * before - 5 * from + 4 * to - after + u * (3 * (from - to) + after - before))
	return clamp(from + 0.5 * u * (to - before + bent), smaller(from, to) * 0.97, larger(from, to) * 1.06)
}

// A place of the drawn body, in the world.
function placeOf(pose: ActorPose, bone: number, x: number, y: number, z: number) {
	const [a = 0, b = 0, c = 0] = Array.map([0, 4, 8], row => {
		const m = bone * 12 + row
		return (
			f32(pose.pieces, m) * x +
			f32(pose.pieces, Number.increment(m)) * y +
			f32(pose.pieces, m + 2) * z +
			f32(pose.pieces, m + 3)
		)
	})
	return new Vec(a, b, c)
}

export class Keyhole {
	private readonly across = new Vec()
	private readonly along = new Vec()
	private readonly land: Land
	private readonly middle = new Vec()
	private readonly pen: Pen
	private readonly right = new Vec()
	private readonly spot = new Vec()
	// Since when it burns.
	private readonly turned = new WeakMap<Fighter, number>()
	private readonly up = new Vec()

	constructor(pen: Pen, land: Land) {
		this.pen = pen
		this.land = land
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'turn') return
		pipe(
			frame.standing,
			Array.findFirst(one => one.body.slot === event.source),
			Option.map(one => this.turned.set(one.body, frame.wall))
		)
	}

	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (one.body.rig.build.weapon.gate && !one.body.dead && one.ink === 0) {
				Option.map(frame.pose(one.nth), pose => {
					this.burn(one, pose, frame)
				})
			}
		}
	}

	private burn(one: Standing, pose: ActorPose, frame: Picture) {
		// Raised, he is dark again. Who comes later finds it burning.
		if (one.left > 0.6) this.turned.delete(one.body)
		else if (one.left <= 0.5 && !this.turned.has(one.body)) this.turned.set(one.body, frame.wall - BURST)
		const since = this.turned.get(one.body) ?? Infinity
		if (since > frame.wall) return
		const t = frame.wall - since
		const deep = this.look(pose)
		if (t < BURST) {
			this.shadow(one, pose, t)
			this.burst(t, frame.calm ? 0 : Math.floor(t / 0.06))
			this.hole(pose, DYE.white, {deep, size: 1.12})
			return
		}
		const tick = frame.calm ? 0 : Math.floor(frame.wall * 12)
		this.hole(pose, DYE.amber, {deep, size: 0.72})
		this.hole(pose, DYE.white, {deep, size: 0.42})
		forRange(0, 5, i => {
			this.pen.choose(ink(MARK.line, DYE.amber), grain((i + tick) % 50, 3), 1, 0.35)
			this.ray(
				Math.PI * (0.12 + 0.19 * i) + 0.2 * (grain(tick, i) - 0.5),
				{from: 0.2, to: 0.33 + 0.1 * grain(Number.increment(tick), i), width: 0.024},
				(i + tick) % 50
			)
		})
	}

	// Where it is and how the eye looks at it. How deep in his head it is seen: from behind it shines out at the back.
	private look(pose: ActorPose) {
		this.middle.set(placeOf(pose, HEAD, 0, MIDDLE, 0.02))
		const eye = this.spot.difference(this.pen.eye, this.middle)
		const deep = placeOf(pose, HEAD, 0, MIDDLE, 1.02).add(this.middle, -1).dot(eye) < 0 ? -0.19 : 0.24
		const flat = larger(1e-6, Math.hypot(eye.x, eye.z))
		this.right.put(eye.z / flat, 0, -eye.x / flat)
		this.up.cross(eye.unit(), this.right)
		return deep
	}

	private hole(pose: ActorPose, dye: number, shape: {readonly deep: number; readonly size: number}) {
		const last = Number.decrement(HOLE.length)
		this.pen.choose(ink(MARK.line, dye), 0.4, 1, 0.05)
		this.pen.sheet(last, 0, (u, v) => {
			const [y, wide] = HOLE[Number.round((Number.increment(u) / 2) * last, 0)] ?? HOLE[0]
			return placeOf(pose, HEAD, v * wide * shape.size, MIDDLE + 0.02 + (y - 0.02) * shape.size, shape.deep)
		})
	}

	// From the rim of the hole outwards, in the plane that faces the eye.
	private ray(angle: number, shape: Ray, seed: number) {
		this.along.scaled(this.right, Math.cos(angle)).add(this.up, Math.sin(angle))
		this.across.scaled(this.right, -Math.sin(angle)).add(this.up, Math.cos(angle))
		this.pen.strip(5, {flat: false}, 0, (point, u, nth) => {
			const off = nth === 0 ? 0 : (grain(seed, nth) - 0.5) * shape.width * 0.9
			point.sum(this.middle, this.along, lerp(shape.from, shape.to, u)).add(this.across, off)
			point.setTip(shape.width * (1 - u) ** 0.8 + 0.002)
		})
	}

	// Black behind, white before; short at the end, never soft.
	private burst(t: number, beat: number) {
		const size = t < 0.26 ? 1 : 1 - (0.8 * (t - 0.26)) / (BURST - 0.26)
		for (const behind of [true, false]) {
			forRange(0, 13, i => {
				const angle = ((i + 0.75 * grain(beat + 5, i)) / 13) * 2 * Math.PI
				const long = (0.55 + 1.05 * grain(beat + 6, i) ** 2) * size
				const wide = 0.7 + 0.6 * grain(beat + 7, i)
				this.pen.choose(ink(MARK.line, behind ? DYE.ink : DYE.white), grain(i + beat * 13, 3), 1, 0.35)
				this.ray(
					angle,
					{from: 0.06, to: 0.2 + long * (behind ? 1.09 : 1), width: wide * (behind ? 0.125 : 0.085)},
					i + beat * 13
				)
			})
		}
	}

	// Thrown by a light that stands behind him: it shoots out, holds, and tears away.
	private shadow(one: Standing, pose: ActorPose, t: number) {
		const by = shiftOf(one)
		const door = Array.makeBy(6, nth => ({at: placeOf(pose, 19, 0.56, lerp(-1.42, 1.42, nth / 5), 0.42), width: 1}))
		const limbs = Array.map(LIMBS, limb => {
			const from = one.body.rig.bones[limb.from]?.at ?? by
			const to = one.body.rig.bones[limb.to]?.at ?? by
			return Array.makeBy(4, nth => ({
				at: new Vec().between(from, to, nth / 3).add(by),
				width: lerp(limb.wide[0], limb.wide[1], nth / 3)
			}))
		})
		const head = Array.map([PLATE, HOLE], rows =>
			Array.map(rows, row => ({at: placeOf(pose, HEAD, 0, MIDDLE + row[0], 0), width: row[1]}))
		)
		Array.forEach([door, ...limbs, ...head], (row, nth) => {
			this.pen.choose(ink(MARK.line, nth === LIMBS.length + 2 ? DYE.paper : DYE.ink), 0.21, 1, 0.03)
			this.cast(one, row, {nth, t})
		})
	}

	// One pull with an uneven hand.
	private cast(one: Standing, row: readonly Wide[], pull: {readonly nth: number; readonly t: number}) {
		const x = one.at.x - Math.sin(one.body.yaw) * 1.9
		const z = one.at.z - Math.cos(one.body.yaw) * 1.9
		const go = smaller(1, 0.35 + pull.t / 0.06)
		const last = Number.decrement(row.length)
		this.pen.strip(PULLS, {flat: true}, 0.95 * clamp((pull.t - 0.26) / (BURST - 0.26)), (point, u, i) => {
			const nth = smaller(Number.decrement(last), Math.floor(u * last))
			const share = u * last - nth
			const from = row[nth]?.at ?? this.middle
			const at = this.spot.between(from, row[Number.increment(nth)]?.at ?? from, share)
			const far = Number.increment(Number.decrement(6 / larger(1.1, one.at.y + 6 - at.y)) * go)
			const ground = this.land.floor(x + (at.x - x) * far, z + (at.z - z) * far, one.at.y)
			point.put(x + (at.x - x) * far, (isFiniteNumber(ground) ? ground : one.at.y) + 0.022, z + (at.z - z) * far)
			point.setTip(widthAt(row, nth, share) * far * (1 - 0.13 * grain(pull.nth + 3, i) ** 2))
		})
	}
}
