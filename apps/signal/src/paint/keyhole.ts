// The light in the Doorman's head. At half his life it is a hard torn burst for a moment, which throws his shadow long
// over the ground with the keyhole in it; from then on it burns until he dies.
import {Array, Number, Option} from 'effect'

import {bone} from './bone.ts'
import {PerBody, standingAt} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Floor} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {ActorPose} from '#render/cast.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, forRange, larger, lerp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// The middle of his lock plate in the drawn body, in metres.
const MIDDLE = 4.16
const HEAD = 4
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

const KEYHOLE = VALUES.keyhole
const SHADOW = VALUES.keyhole.shadow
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

export class Keyhole implements FightEffect {
	private readonly floor: Floor
	private readonly pen: Pen
	private readonly across = new Vec()
	private readonly along = new Vec()
	private readonly eye = new Vec()
	private readonly local = new Vec()
	private readonly middle = new Vec()
	private readonly right = new Vec()
	private readonly spot = new Vec()
	private readonly up = new Vec()
	// Since when it burns.
	private readonly turned = new PerBody(() => ({since: Infinity}))
	constructor(kit: Kit) {
		this.floor = kit.floor
		this.pen = kit.pen
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'turn') return
		Option.map(standingAt(frame, event.source), one => {
			this.turned.of(one.body).since = frame.wall
		})
	}

	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (VALUES.bodies[one.body.kind.name].burns && !one.body.dead && one.ink === 0) {
				Option.map(frame.pose(one.nth), pose => {
					this.burn(one, pose, frame)
				})
			}
		}
	}

	private burn(one: Standing, pose: ActorPose, frame: Picture) {
		const kept = this.turned.of(one.body)
		// Raised, he is dark again. Who comes later finds it burning.
		if (one.left > KEYHOLE.dark) kept.since = Infinity
		else if (one.left <= KEYHOLE.burns && kept.since === Infinity) kept.since = frame.wall - KEYHOLE.burst.lasts
		const t = frame.wall - kept.since
		if (t < 0) return
		const deep = this.look(pose)
		if (t < KEYHOLE.burst.lasts) {
			this.shadow(one, pose, t)
			this.burst(t, frame.calm ? 0 : Math.floor(t / KEYHOLE.burst.each))
			this.hole(pose, DYE.white, deep, KEYHOLE.burst.size)
			return
		}
		const tick = frame.calm ? 0 : Math.floor(frame.wall * KEYHOLE.glow.beat)
		this.hole(pose, DYE.amber, deep, KEYHOLE.glow.amber)
		this.hole(pose, DYE.white, deep, KEYHOLE.glow.white)
		forRange(0, KEYHOLE.glow.count, i => {
			this.pen.choose(ink(MARK.line, DYE.amber), grain((i + tick) % 50, 3), KEYHOLE.lift)
			this.ray(
				Math.PI * (0.12 + 0.19 * i) + 0.2 * (grain(tick, i) - 0.5),
				{
					from: KEYHOLE.glow.starts,
					to: within(KEYHOLE.glow.long, grain(Number.increment(tick), i)),
					width: KEYHOLE.glow.width
				},
				(i + tick) % 50
			)
		})
	}

	// Where it is and how the eye looks at it. How deep in his head it is seen: from behind it shines out at the back.
	private look(pose: ActorPose) {
		bone(pose.pieces, HEAD, this.local.put(0, MIDDLE, 0.02), this.middle)
		bone(pose.pieces, HEAD, this.local.put(0, MIDDLE, 1.02), this.spot).add(this.middle, -1)
		this.eye.difference(this.pen.eye, this.middle)
		const isBehind = this.spot.dot(this.eye) < 0
		const flat = larger(1e-6, Math.hypot(this.eye.x, this.eye.z))
		this.right.put(this.eye.z / flat, 0, -this.eye.x / flat)
		this.up.cross(this.eye.unit(), this.right)
		return isBehind ? KEYHOLE.deep.behind : KEYHOLE.deep.before
	}

	private hole(pose: ActorPose, dye: number, deep: number, size: number) {
		const last = Number.decrement(KEYHOLE.hole.length)
		this.pen.choose(ink(MARK.line, dye), 0.4, 0.05)
		this.pen.sheet(last, (u, v) => {
			const [y = 0, wide = 0] = KEYHOLE.hole[Number.round((Number.increment(u) / 2) * last, 0)] ?? []
			this.local.put(v * wide * size, MIDDLE + 0.02 + (y - 0.02) * size, deep)
			return bone(pose.pieces, HEAD, this.local, this.spot)
		})
	}

	// From the rim of the hole outwards, in the plane that faces the eye.
	private ray(angle: number, shape: Ray, seed: number) {
		this.along.scaled(this.right, Math.cos(angle)).add(this.up, Math.sin(angle))
		this.across.scaled(this.right, -Math.sin(angle)).add(this.up, Math.cos(angle))
		this.pen.strip(5, (point, u, nth) => {
			const off = nth === 0 ? 0 : (grain(seed, nth) - 0.5) * shape.width * 0.9
			point.sum(this.middle, this.along, lerp(shape.from, shape.to, u)).add(this.across, off)
			point.setTip(shape.width * (1 - u) ** 0.8 + 0.002)
		})
	}

	// Black behind, white before; short at the end, never soft.
	private burst(t: number, tick: number) {
		const size =
			t < KEYHOLE.burst.holds ? 1 : 1 - (0.8 * (t - KEYHOLE.burst.holds)) / (KEYHOLE.burst.lasts - KEYHOLE.burst.holds)
		for (const ray of KEYHOLE.rays) {
			forRange(0, KEYHOLE.burst.count, i => {
				const angle = ((i + 0.75 * grain(tick + 5, i)) / KEYHOLE.burst.count) * 2 * Math.PI
				const long = within(KEYHOLE.burst.long, grain(tick + 6, i) ** 2) * size
				this.pen.choose(ink(MARK.line, ray.dye), grain(i + tick * 13, 3), KEYHOLE.lift)
				this.ray(
					angle,
					{from: 0.06, to: 0.2 + long * ray.long, width: within(KEYHOLE.burst.wide, grain(tick + 7, i)) * ray.width},
					i + tick * 13
				)
			})
		}
	}

	// Thrown by a light that stands behind him: it shoots out, holds, and tears away.
	private shadow(one: Standing, pose: ActorPose, t: number) {
		const by = shiftOf(one)
		const door = Array.makeBy(6, nth => ({
			at: bone(pose.pieces, 19, this.local.put(0.56, lerp(-1.42, 1.42, nth / 5), 0.42), new Vec()),
			width: 1
		}))
		const limbs = Array.map(LIMBS, limb => {
			const from = one.body.rig.bones[limb.from]?.at ?? by
			const to = one.body.rig.bones[limb.to]?.at ?? by
			return Array.makeBy(4, nth => ({
				at: new Vec().between(from, to, nth / 3).add(by),
				width: lerp(limb.wide[0], limb.wide[1], nth / 3)
			}))
		})
		const head = Array.map([KEYHOLE.plate, KEYHOLE.hole], rows =>
			Array.map(rows, row => ({
				at: bone(pose.pieces, HEAD, this.local.put(0, MIDDLE + (row[0] ?? 0), 0), new Vec()),
				width: row[1] ?? 0
			}))
		)
		Array.forEach([door, ...limbs, ...head], (row, nth) => {
			// Only the hole is light.
			this.pen.choose(ink(MARK.line, nth === LIMBS.length + 2 ? DYE.paper : DYE.ink), 0.21, 0.03)
			this.pen.fade(0.95 * clamp((t - KEYHOLE.burst.holds) / (KEYHOLE.burst.lasts - KEYHOLE.burst.holds)))
			this.pen.lie()
			this.cast(one, row, nth, t)
		})
	}

	// One pull with an uneven hand.
	private cast(one: Standing, row: readonly Wide[], seed: number, t: number) {
		const x = one.at.x - Math.sin(one.body.yaw) * SHADOW.behind
		const z = one.at.z - Math.cos(one.body.yaw) * SHADOW.behind
		const go = smaller(1, SHADOW.starts + t / SHADOW.out)
		const last = Number.decrement(row.length)
		this.pen.strip(PULLS, (point, u, i) => {
			const nth = smaller(Number.decrement(last), Math.floor(u * last))
			const share = u * last - nth
			const from = row[nth]?.at ?? this.middle
			const at = this.spot.between(from, row[Number.increment(nth)]?.at ?? from, share)
			const far = Number.increment(Number.decrement(SHADOW.up / larger(1.1, one.at.y + SHADOW.up - at.y)) * go)
			const toX = x + (at.x - x) * far
			const toZ = z + (at.z - z) * far
			point.put(toX, this.floor.height(toX, toZ, one.at.y) + 0.022, toZ)
			point.setTip(widthAt(row, nth, share) * far * (1 - 0.13 * grain(seed + 3, i) ** 2))
		})
	}
}
