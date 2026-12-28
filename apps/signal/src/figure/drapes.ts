// What hangs and drifts on a body: its cloths, its ribbons and its loose pieces. Only looks; nothing here counts.
import {Array, Option, Predicate, Record} from 'effect'

import {LOOKS} from './looks.ts'
import type {Look} from './looks.ts'
import {Paper} from './paper.ts'
import {KNOT_STEP, Ribbon} from './ribbon.ts'
import {Capsule, Sheet} from './sheet.ts'
import type {Air} from './sheet.ts'

import type {ActorPose} from '#render/cast.ts'
import type {Body} from '#rules/body.ts'
import {exactCos, exactHypot, exactSin} from '#rules/exact.ts'
import {clamp, forRange, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Metres a second: of what goes beyond, in a flight, the cloth feels nothing and is carried along.
const PACE = 9
// Metres by which cloth stands off the body.
const OFF = 0.022
// How far each piece drifts on its own; nothing holds them to each other.
const LOOSE = [0.8, 0, 0.7, 0, 1, 0.6, 0.6, 0.45, 0.45, 0, 0, 0, 0, 0.35, 0.35, 0, 0, 0, 0, 0] as const

// Seconds into its fall at which a cage meets the ground.
const OUT = {die: 0.9, dieback: 0.55} as const

// The light in a cage. From the deadly blow on it sinks and comes back twice, never more: quick flashes hurt some eyes.
function burns(body: Body) {
	const end = body.act.name === 'die' || body.act.name === 'dieback' ? OUT[body.act.name] : 0
	if (end === 0) return body.dead ? 0 : 1
	const share = body.act.t / end
	return share >= 1 ? 0 : (1 - 0.5 * share) * (0.55 + 0.45 * exactCos(share * 4 * Math.PI))
}

class Drift {
	readonly off = new Vec()
	private readonly before = new Vec()
	private first = true
	private readonly speed = new Vec()
	private readonly was = new Vec()

	step(at: Vec, loose: number, dt: number) {
		for (const axis of ['x', 'y', 'z'] as const) {
			const speed = this.first ? 0 : (at[axis] - this.before[axis]) / dt
			const pushed = this.first ? 0 : clamp((speed - this.was[axis]) / dt, -140, 140)
			this.was[axis] = speed
			this.speed[axis] += (-this.off[axis] * 420 - this.speed[axis] * 14 - pushed * 0.3 * loose) * dt
			this.off[axis] = clamp(this.off[axis] + this.speed[axis] * dt, -0.1, 0.1)
		}
		this.before.set(at)
		this.first = false
	}
}

export class Drapes {
	readonly pose: ActorPose
	private readonly across = new Vec()
	private readonly ahead = new Vec()
	private readonly body: Body
	private readonly capsules: readonly Capsule[] = Array.makeBy(11, () => new Capsule())
	private readonly drifts: readonly Drift[] = Array.map(LOOSE, () => new Drift())
	private readonly laid = new Vec()
	private readonly look: Look
	private readonly ribbons: readonly Ribbon[]
	private readonly sheets: Readonly<Record<string, Sheet>>
	private sleep = 0
	private time: number
	private readonly up = new Vec()
	private readonly was = new Vec()
	private readonly wind = new Vec()

	constructor(body: Body, seed: number) {
		this.body = body
		this.look = LOOKS[body.kind.name]
		this.sheets = Record.map(this.look.cuts, cut => (body.kind.glides ? new Paper(cut, body) : new Sheet(cut)))
		this.ribbons = Array.map(this.look.bands, band => new Ribbon(band))
		this.time = seed * 9
		this.was.set(body.rig.pelvis.at)
		this.pose = {
			cloth: Record.map(this.sheets, sheet => new Float32Array(sheet.points.length)),
			colour: -1,
			ink: 0,
			light: 0,
			line: Option.none(),
			pieces: new Float32Array(LOOSE.length * 12),
			ribbons: Array.map(this.ribbons, ribbon => ({
				name: ribbon.band.name,
				points: new Float32Array(ribbon.points.length),
				width: ribbon.width
			})),
			tear: Option.none()
		}
	}

	step(dt: number) {
		if (dt <= 0) return
		this.time += dt
		this.stream(dt)
		this.lay()
		this.puff()
		this.rest(dt)
		if (this.sleep < 1) this.blow(dt)
		Array.forEach(this.body.rig.bones, (bone, index) => {
			const loose = LOOSE[index] ?? 0
			if (loose > 0) this.drifts[index]?.step(bone.at, loose, dt)
		})
	}

	private blow(dt: number) {
		const gust = 0.6 + 0.4 * exactSin(this.time * 0.7) + 0.3 * exactSin(this.time * 1.9)
		const live = 1 - this.body.slack
		this.wind.put(
			(-1.6 * gust + exactSin(this.time * 6) * 0.5) * live,
			exactSin(this.time * 4.3) * 0.4 * live,
			-1.1 * gust * live
		)
		const air: Air = {doze: this.sleep, dt, slack: this.body.slack, time: this.time, wind: this.wind}
		for (const sheet of Record.values(this.sheets)) sheet.step(this.body.rig, this.capsules, air)
		for (const ribbon of this.ribbons) ribbon.step(this.body.rig, air)
	}

	private stream(dt: number) {
		const x = this.body.rig.pelvis.at.x - this.was.x
		const y = this.body.rig.pelvis.at.y - this.was.y
		const z = this.body.rig.pelvis.at.z - this.was.z
		const far = exactHypot(x, y, z)
		this.was.set(this.body.rig.pelvis.at)
		const travel = PACE * dt
		// In a long frame a loose tail cannot catch up if its tie travels farther than a knot can follow.
		const loose = smaller(travel, KNOT_STEP)
		if (far <= loose) return
		for (const part of [...Record.values(this.sheets), ...this.ribbons]) {
			const limit = part instanceof Ribbon && Option.isNone(part.band.to) ? loose : travel
			if (far > limit) {
				const share = 1 - limit / far
				part.carry(x * share, y * share, z * share)
			}
		}
	}

	private lay() {
		Array.forEach(this.body.rig.solids, (part, index) => {
			this.capsules[index]?.lay(part.a, part.b, part.radius + OFF)
		})
		this.limb(8, [5, 7], 0.07)
		this.limb(9, [6, 8], 0.07)
		this.limb(10, [5, 6], this.look.shoulders)
	}

	private limb(capsule: number, ends: readonly [number, number], radius: number) {
		const from = this.body.rig.bones[ends[0]]
		const to = this.body.rig.bones[ends[1]]
		if (Predicate.isUndefined(from) || Predicate.isUndefined(to)) return
		this.capsules[capsule]?.lay(from.at, to.at, radius * this.body.k)
	}

	// A thumb has landed: the mantle answers in the same picture.
	private puff() {
		const push = this.body.gust * 0.012
		this.body.gust = 0
		if (push === 0) return
		this.sheets['mantle']?.puff(exactSin(this.body.yaw) * push, 0.6 * push, exactCos(this.body.yaw) * push)
	}

	// Lying cloth comes to rest.
	private rest(dt: number) {
		if (this.body.slack >= 1) {
			this.sleep = this.body.rig.pelvis.at.distance(this.laid) > 1e-5 ? 0 : smaller(1, this.sleep + dt)
		}
		if (this.body.slack === 0) this.sleep = 0
		this.laid.set(this.body.rig.pelvis.at)
	}

	// All of it as the look takes it, that far from where the body is.
	show(shift: {readonly x: number; readonly y: number; readonly z: number}, options: {readonly calm: boolean}) {
		const by = [shift.x, shift.y, shift.z] as const
		Record.map(this.sheets, (sheet, name) => {
			this.pose.cloth[name]?.set(sheet.points.map((value, index) => value + (by[index % 3] ?? 0)))
		})
		Array.forEach(this.ribbons, (ribbon, nth) => {
			this.pose.ribbons[nth]?.points.set(ribbon.points.map((value, index) => value + (by[index % 3] ?? 0)))
		})
		forRange(0, LOOSE.length, index => {
			this.place(index, by)
		})
		this.pose.light = Option.isSome(this.look.cage) ? burns(this.body) : 0
		// The hand that draws starts anew five times a second.
		if (this.body.rig.build.weapon.claw) {
			this.pose.line = Option.some([
				options.calm ? 0 : Math.floor(this.time * 5) % 997,
				this.body.drawn.paper,
				0.47,
				-0.025
			])
		}
		if (this.body.kind.glides) this.pose.tear = Option.some([this.body.tear.rip, 1, options.calm ? 0 : this.time])
		return this.pose
	}

	private place(index: number, by: readonly [number, number, number]) {
		const bone = this.body.rig.bones[index]
		const joint = this.look.joints[index]
		const off = this.drifts[index]?.off
		if (Predicate.isUndefined(bone) || Predicate.isUndefined(joint) || Predicate.isUndefined(off)) return
		// The bone's own axes, turned into the world: a column each.
		this.across.put(1, 0, 0).turn(bone.turn)
		this.up.put(0, 1, 0).turn(bone.turn)
		this.ahead.put(0, 0, 1).turn(bone.turn)
		Array.forEach(['x', 'y', 'z'] as const, (axis, row) => {
			const a = this.across[axis]
			const b = this.up[axis]
			const c = this.ahead[axis]
			const at = bone.at[axis] + off[axis] + (by[row] ?? 0)
			this.pose.pieces.set(
				[a, b, c, at - a * (joint[0] ?? 0) - b * (joint[1] ?? 0) - c * (joint[2] ?? 0)],
				index * 12 + row * 4
			)
		})
	}
}
