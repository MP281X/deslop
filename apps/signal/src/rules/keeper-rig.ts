// The same twenty transforms travel to friends and the GPU as for a swordsman. They
// articulate different chains: a suspended axle, or four legs and a hinged dorsal fan.
import {Option} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, smaller, smooth} from './math.ts'
import type {Vec3} from './math.ts'
import type {Motion} from './motion.ts'
import {Pose, leftOf} from './motion.ts'
import {FOE} from './skeleton.ts'
import type {Bone, Build, Rig} from './skeleton.ts'
import {Quat, Vec} from './vector.ts'

const DOWN: Vec3 = [0, -1, 0]
const TURN = 2 * Math.PI
const WEAPON = {...FOE.weapon, end: 0, from: 0, gap: 0, one: true, to: 1}
function girth(x: number, z: number, radius: number) {
	return {a: new Vec(x, 0, z), b: new Vec(-x, 0, -z), radius}
}

export const SENTINEL: Build = {
	...FOE,
	ankle: 0.26,
	arm: 1.3,
	ball: 0.36,
	chest: 0.6,
	fore: 1.8,
	head0: new Vec(-0.27, 0, 0),
	head1: new Vec(0.36, 0, 0),
	hip: 0.58,
	hipY: 0,
	k: 2.26,
	neck: 0.8,
	radii: {belly: 0.31, fore: 0.32, head: 0.29, hips: 0.42, ribs: 0.55, shin: 0.4, thigh: 0.37, upper: 0.31},
	shin: 0.84,
	shoulder: 1.2,
	shoulderY: 0.55,
	stand: Option.some([
		[0.58, 0.35],
		[-0.58, 0.35]
	]),
	thigh: 0.9,
	trunk: [girth(0.51, 0, 0.4), girth(0, 0, 0.3), girth(0.81, 0, 0.49)],
	waist: 0.4,
	weapon: {...WEAPON, mass: 90},
	weight: 1300
}
export const STALKER: Build = {
	...FOE,
	ankle: 0.13,
	arm: 0.55,
	fore: 0.83,
	head0: new Vec(0, 0, 0),
	head1: new Vec(0, -0.05, 0.59),
	hip: 0.35,
	hipY: 0,
	k: 1.09,
	radii: {belly: 0.31, fore: 0.16, head: 0.26, hips: 0.41, ribs: 0.42, shin: 0.17, thigh: 0.31, upper: 0.24},
	shin: 0.86,
	shoulder: 0.38,
	shoulderY: 0,
	stand: Option.some([
		[0.42, -0.9],
		[-0.42, -0.9]
	]),
	thigh: 0.67,
	trunk: [girth(0.16, 0.18, 0.38), girth(0, 0.39, 0.29), girth(0, 0.3, 0.43)],
	weapon: WEAPON,
	weight: 260
}

// Shortest arc from a segment at bind to the one solved below, in the animal's frame.
class Chain {
	private readonly axis = new Vec()
	private readonly to = new Vec()
	private readonly from = new Vec()
	private readonly normal = new Vec()
	private readonly delta = new Quat()

	align(frame: Quat, a: Bone, b: Bone, bind: Vec3) {
		const to = this.to.difference(b.at, a.at)
		to.unturned(frame, to).unit()
		const from = this.from.put(...bind).unit()
		const dot = 1 + from.dot(to)
		const n = this.normal.cross(from, to)
		if (dot < 0.00001) this.delta.put(1, 0, 0, 0)
		else this.delta.put(n.x, n.y, n.z, dot).unit()
		a.turn.product(frame, this.delta)
	}

	bend(frame: Quat, base: Bone, knee: Bone, end: Bone, lengths: readonly [number, number], pole: Vec3) {
		const [upper, lower] = lengths
		const axis = this.axis.difference(end.at, base.at)
		const length = larger(0.001, axis.length())
		axis.scale(1 / length)
		const d = clamp(length, Math.abs(upper - lower) + 0.001, upper + lower - 0.001)
		end.at.sum(base.at, axis, d)
		const x = (upper * upper - lower * lower + d * d) / (2 * d)
		const y = Math.sqrt(larger(0, upper * upper - x * x))
		const normal = this.normal.put(...pole).turn(frame)
		normal.add(axis, -normal.dot(axis)).unit()
		knee.at.sum(base.at, axis, x).add(normal, y)
	}
}

export class KeeperRig {
	private readonly pose = new Pose()
	private readonly frame = new Quat()
	private readonly angle = new Quat()
	private readonly chain = new Chain()
	private readonly shift = new Vec()
	private readonly velocity = new Vec()
	private readonly body: Fighter
	private walk = 0
	constructor(body: Fighter) {
		this.body = body
	}

	private point(bone: Bone, x: number, y: number, z: number) {
		const f: Fighter = this.body
		bone.at
			.put(x, y + f.alt + f.ground.ride, z)
			.turn(this.frame)
			.add(f.place)
		bone.turn.set(this.frame)
	}
	private turn(bone: Bone, v: Vec) {
		bone.turn.product(this.frame, this.angle.euler(v.x, v.y, v.z))
	}
	private stride(side: number, lead: number) {
		const f: Fighter = this.body
		// A paw carries the whole distance of the stance backwards under the body.
		// The quicker return is off the ground. The hind pair lands just after the opposite claws.
		const phase = (f.feet.phase + lead + (side === 1 ? 0 : 0.5)) % 1
		const duty = f.kind.build === SENTINEL ? 0.6 : 0.49
		const rising = smooth(phase, duty, 1)
		const d = (phase < duty ? duty * 0.5 - phase : duty * (rising - 0.5)) * this.walk
		const step = this.shift.put(this.velocity.x * d, 0.24 * this.walk * exactSin(Math.PI * rising), this.velocity.z * d)
		const lunge: Motion['lunge'] = f.act.def.lunge
		if (lunge.far === 0 || f.act.t < lunge.from - 0.19 || f.act.t > lunge.to + 0.19) return step
		// In the two leaps all four feet leave the rock. Otherwise carry the
		// leading foot first and let the other stay behind under the load.
		const flies = f.act.name === 'crossing' || f.act.name === 'bound'
		const first = (side === -1) === (lead === 0)
		const early = first ? 0.17 : -0.02
		const late = first ? -0.02 : 0.17
		const spring = lead > 0 ? 0.11 : 0.04
		const catchUp = lead > 0 ? 0.01 : 0.15
		const lift = lunge.from - (flies ? spring : early)
		const land = lunge.to + (flies ? catchUp : late)
		const phaseOfStep = smooth(f.act.t, lift, land)
		const high = exactSin(Math.PI * phaseOfStep)
		if (flies) {
			step.y += (lead > 0 ? 0.14 : 0.41) * high
			step.z += (lead > 0 ? 0.1 : -0.53) * high
		} else {
			const span = lunge.far * f.act.reach
			step.y += 0.27 * high * smaller(1, Math.abs(span) * 2)
			step.z += clamp(leftOf(f.act.def, f.act.reach, f.act.t) - span * (1 - phaseOfStep), -0.65, 0.65)
		}
		return step
	}

	write(dt: number) {
		const f: Fighter = this.body
		const stone = f.kind.build === SENTINEL
		const act = f.act
		const p = this.pose
		const rig = f.rig
		this.frame.euler(f.yaw, 0, 0)
		rig.setGround(f.place.y + f.ground.ride, f.ground.rail.x, f.ground.rail.z, f.place.x, f.place.z)
		const speed = exactHypot(f.velocity.x, f.velocity.z)
		const stride = stone ? 0.75 : 0.61
		const before = f.feet.phase
		f.feet.phase = (before + dt * smaller(speed / (stride * 3), stone ? 1.15 : 2.7)) % 1
		this.walk = smooth(speed, 0.02, 1.35) * (act.on ? 1 - smooth(act.t, 0, 0.19) : 1)
		this.velocity
			.unturned(this.frame, f.velocity)
			.unit()
			.scale(stride * 3)
		if (this.walk > 0.45 && Math.floor(before * 2) !== Math.floor(f.feet.phase * 2)) {
			f.tell('step', rig.legs[f.feet.phase < 0.5 ? 0 : 1].toe.at, 1)
		}
		if (act.name === 'fall') {
			f.kind.motions['die']?.keys.write(p, smaller(0.94, 0.2 + act.t * 2.2))
			p.towards(f.kind.spent, smooth(act.t, act.def.dur * 0.68, act.def.dur))
		} else if (act.def.power > 0 || f.dead) {
			act.def.keys.write(p, act.t)
		} else {
			f.kind.carry.write(p, 0)
			if (act.on) {
				const down = smooth(act.t, 0, 0.16) * (1 - smooth(act.t, act.def.dur * 0.65, act.def.dur))
				p.towards(f.kind.spent, down)
			}
		}
		// A parry can stop a paw in full extension. Settle from the last local
		// pose (already on tape), not from the bind pose or from the floor.
		if (!f.first && act.on && act.def.power === 0 && act.t < 0.19) {
			p.towards(f.bearing.now, clamp(1 - (4 * dt) / larger(0.001, 0.19 - act.t)))
		}
		f.bearing.now.towards(p, 1)
		const beat = TURN * f.feet.phase
		const settle = this.walk * exactCos(2 * beat)
		p.place.y += (f.dead ? 0 : 0.035 * exactSin(f.breath)) - settle * (stone ? 0.095 : 0.12)
		p.chest.z += this.walk * (stone ? 0.12 : 0.08) * exactSin(beat - 0.4)
		p.hips.x += 0.12 * this.walk * exactSin(beat)
		this.point(rig.pelvis, p.place.x, p.place.y, p.place.z)
		this.turn(rig.pelvis, p.hips)
		this.turn(rig.chest, p.chest)
		if (rig.lies || f.ground.along > 0) f.ground.incline(dt, rig.pelvis.at, [rig.pelvis.turn, rig.chest.turn])
		rig.belly.turn.blend(rig.pelvis.turn, rig.chest.turn, 0.5)
		if (stone) this.sentinel()
		else this.stalker()
		if (rig.lies) this.rest(rig)
		for (const arm of rig.arms) {
			arm.shoulder.set(arm.upper.at)
			arm.grip.set(arm.hand.at)
		}
		f.blade.held.set(rig.arms[1].hand.at)
		f.blade.turn.set(rig.arms[1].hand.turn)
		rig.weapon.at.set(f.blade.held)
		rig.weapon.turn.set(f.blade.turn)
		f.blade.tipSpeed.difference(f.blade.tip, f.tipBefore).scale(1 / larger(dt, 0.001))
		rig.solid()
	}

	// Let the lowest trunk capsule bear the weight. The lower limbs and
	// knuckles fold against the same plane, including on an uphill fall.
	private rest(rig: Rig) {
		rig.solid()
		const sink = smooth(this.body.act.t, 0.35, 0.81)
		const low = {gap: Infinity}
		for (const part of rig.core) {
			low.gap = smaller(low.gap, smaller(rig.above(part.a), rig.above(part.b)) - part.radius)
		}
		const drop = smaller(0, low.gap) + larger(0, low.gap) * sink
		for (const bone of rig.bones) {
			bone.at.add(rig.normal, -drop)
			bone.at.add(rig.normal, larger(0, 0.03 - rig.above(bone.at)))
		}
		for (const leg of rig.legs) {
			for (const joint of [leg.thigh, leg.shin, leg.foot]) {
				joint.at.add(rig.normal, larger(0, leg.solidThigh.radius - rig.above(joint.at)))
			}
		}
	}

	private sentinel() {
		const f: Fighter = this.body
		const p = this.pose
		const r: Rig = f.rig
		r.pelvis.point(r.belly.at, 0, 0.4, 0)
		r.belly.point(r.chest.at, 0, 0.6, 0)
		const split = f.hp < f.full * 0.55
		r.chest.point(r.neck.at, split ? -1.17 : -0.95, split ? 0.93 : 0.8, 0)
		r.neck.turn.product(r.chest.turn, this.angle.euler(p.blade.x, p.blade.y, p.blade.z + (split ? 0.14 : 0)))
		r.chest.point(r.head.at, -0.75, 0.65, split ? 0.72 : 0.45)
		r.head.turn.product(r.chest.turn, this.angle.euler(0, split ? 0.61 : 0, 0))
		for (const leg of r.legs) {
			const side = leg.side
			r.pelvis.point(leg.thigh.at, side * 0.58, 0, 0)
			const d = this.stride(side, 0)
			this.point(leg.foot, side * 0.58 + d.x, 0.26 + d.y, d.z)
			leg.foot.at.y += r.low(leg.foot.at) - r.ground
			this.chain.bend(this.frame, leg.thigh, leg.shin, leg.foot, [0.9, 0.84], [side * 0.27, 0, 1])
			this.chain.align(this.frame, leg.thigh, leg.shin, DOWN)
			this.chain.align(this.frame, leg.shin, leg.foot, DOWN)
			leg.foot.point(leg.toe.at, 0, 0, 0.36)
			leg.toe.turn.set(leg.foot.turn)
		}
		for (const arm of r.arms) {
			const long = arm.side === -1
			const goal = long ? p.grip : p.palm
			const fold =
				long && (f.act.name === 'sluice' || f.act.name === 'weight' || f.act.name === 'rip')
					? smooth(f.act.t, 0, 0.32) * smooth(f.act.def.dur - f.act.t, 0, 0.32)
					: 0
			r.chest.point(arm.upper.at, long ? -1.2 : 1, long ? 0.55 : 0.35, 0)
			this.point(arm.hand, goal.x, goal.y, goal.z + this.walk * exactSin(TURN * f.feet.phase) * arm.side * 0.41)
			this.chain.bend(
				this.frame,
				arm.upper,
				arm.fore,
				arm.hand,
				[long ? 1.3 : 1, long ? 1.8 : 0.8],
				long ? [arm.side + 1.25 * fold, -0.42 - 0.58 * fold, -0.8 + 0.42 * fold] : [1, 0.06, -1.7]
			)
			this.chain.align(this.frame, arm.upper, arm.fore, long ? [-0.25, -1.3, 0] : DOWN)
			this.chain.align(this.frame, arm.fore, arm.hand, long ? [-0.22, -1.8, 0] : DOWN)
			arm.hand.turn.set(arm.fore.turn)
		}
		const iron = r.arms[1]
		f.blade.root.between(iron.fore.at, iron.hand.at, 0.07)
		iron.hand.point(f.blade.tip, 0, -0.37, 0)
	}

	private stalker() {
		const f: Fighter = this.body
		const p = this.pose
		const r: Rig = f.rig
		r.pelvis.point(r.belly.at, 0, -0.12, 0.98)
		r.belly.point(r.chest.at, 0, 0.14, 0.73)
		r.chest.point(r.head.at, 0, -0.04, 0.56)
		r.head.turn.product(r.chest.turn, this.angle.euler(p.look.x, p.look.y, 0))
		r.chest.point(r.neck.at, 0, 0.28, -0.09)
		const fan = p.blade.y + (f.hp < f.full * 0.5 ? 0.19 : 0) + (f.dead ? 0 : 0.042 * exactSin(f.breath * 2))
		r.neck.turn.product(r.chest.turn, this.angle.euler(p.blade.x, fan, p.blade.z))
		const leap = f.act.name === 'bound' || f.act.name === 'crossing'
		for (const leg of r.legs) {
			const s = leg.side
			r.pelvis.point(leg.thigh.at, 0.35 * s, 0, 0)
			const d = this.stride(s, 0)
			this.point(leg.toe, s * 0.42 + d.x, 0.13 + d.y, -1.04 + d.z)
			leg.toe.at.y += r.low(leg.toe.at) - r.ground
			leg.toe.point(leg.foot.at, -0.01 * s, 0.27 - (leap ? 0.4 * d.y : 0), -0.3)
			this.chain.bend(this.frame, leg.thigh, leg.shin, leg.foot, [0.67, 0.86], [s * 0.25, 0, 1])
			this.chain.align(this.frame, leg.thigh, leg.shin, [0.1 * s, -0.48, 0.46])
			this.chain.align(this.frame, leg.shin, leg.foot, [-0.04 * s, -0.24, -0.82])
			this.chain.align(this.frame, leg.foot, leg.toe, [0.01 * s, -0.27, 0.3])
		}
		for (const arm of r.arms) {
			const s = arm.side
			const goal = s === 1 ? p.palm : p.grip
			const d = this.stride(s, 0.44)
			r.chest.point(arm.upper.at, s * 0.38, -0.01, 0.04)
			this.point(arm.hand, goal.x + d.x, goal.y + d.y, goal.z + d.z)
			arm.hand.at.y += r.low(arm.hand.at) - r.ground
			this.chain.bend(this.frame, arm.upper, arm.fore, arm.hand, [0.55, 0.83], [s * 0.58, -0.27, -1])
			this.chain.align(this.frame, arm.upper, arm.fore, [0.05 * s, -0.46, -0.3])
			this.chain.align(this.frame, arm.fore, arm.hand, [0.03 * s, -0.5, 0.66])
		}
		if (f.act.name === 'nail') {
			f.blade.root.set(r.arms[1].fore.at)
			r.arms[1].hand.point(f.blade.tip, 0, 0, 0.41)
		} else if (f.act.name === 'broadside') {
			f.blade.root.set(r.neck.at)
			r.neck.point(f.blade.tip, 0, 1.04, -1.28)
		} else {
			f.blade.root.set(r.chest.at)
			r.head.point(f.blade.tip, 0, -0.12, 0.8)
		}
	}
}
