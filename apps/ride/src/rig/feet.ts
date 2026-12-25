// Where his feet stand they stand: one that is too far off steps over.
import {Array, Function, Number, Option, Order, Tuple, pipe} from 'effect'

import type {Stand} from './moves.ts'
import type {Stance} from './score.ts'
import {LEG, Side, hipOf, toward, turned, wayOf} from './skeleton.ts'
import type {Sided, Trunk} from './skeleton.ts'

import {add, clamp, len, lerp, mix, sub, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {placeBy} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const SOLE = 0.088

type Stepping = {readonly from: Vec3; readonly u: number; readonly yaw: number}

export type Ground = (x: number, z: number) => number

export type Tread = {
	readonly dt: number
	readonly ground: Ground
	// A blow or a landing: he steps at once and fast.
	readonly isQuick: boolean
	readonly isRunning: boolean
	readonly root: Frame
	readonly stance: Stance
	readonly stand: Stand
	readonly trunk: Trunk
	readonly yaw: number
}

// The ball of the foot from the ankle; `way` -1: back again.
function ball(ankle: Vec3, yaw: number, tip: number, way = 1) {
	// The toe or the heel, whichever is down.
	const toe = tip > 0 ? 0.125 : -0.08
	const ahead = (toe * Math.cos(tip) - SOLE * Math.sin(tip)) * way
	const down = (SOLE * Math.cos(tip) + toe * Math.sin(tip)) * way
	return Tuple.make(ankle[0] + Math.sin(yaw) * ahead, ankle[1] - down, ankle[2] + Math.cos(yaw) * ahead)
}

function apart(a: Vec3, b: Vec3) {
	return Math.hypot(a[0] - b[0], a[2] - b[2])
}

class Foot {
	at: Vec3 = [0, 0, 0]
	yaw = 0
	isOn = false
	going: Option.Option<Stepping> = Option.none()
	// The ankle in the last picture.
	last: Option.Option<Vec3> = Option.none()

	begin(t: Tread, want: Vec3, yaw: number, tip: number) {
		this.isOn = true
		this.yaw = yaw
		this.going = Option.none()
		this.at = want
		if (t.isRunning) return
		pipe(
			this.last,
			Option.map(last => ball(last, yaw, tip)),
			// Near enough, it is there already.
			Option.filter(at => len(sub(at, want)) >= 0.04),
			Option.map(from => {
				this.at = from
				this.going = Option.some({from, u: 0, yaw})
			})
		)
	}

	stepOver(t: Tread, want: Vec3, yaw: number) {
		return Option.match(this.going, {
			onNone: Function.constant(0),
			onSome: going => {
				const u = clamp(going.u + t.dt / (t.isQuick ? 0.065 : 0.17))
				const e = u * u * (3 - 2 * u)
				this.at = mix(going.from, want, e)
				this.yaw = going.yaw + wrap(yaw - going.yaw) * e
				this.going = u >= 1 ? Option.none() : Option.some({...going, u})
				return Math.sin(u * Math.PI) * Number.min(0.1, 0.02 + len(sub(going.from, want)) * 0.35)
			}
		})
	}
}

function free(t: Tread, side: Side) {
	const local: Vec3 =
		side === 'L' ? [t.stance.lx, t.stance.ly, t.stance.lz * 1.12] : [t.stance.rx, t.stance.ry, t.stance.rz * 1.12]
	const at = placeBy(t.root, local)
	return t.stance.tuck > 0 ? mix(at, placeBy(t.trunk.hips, [wayOf(side) * 0.115, -0.13, 0.2]), t.stance.tuck) : at
}

export function stands(t: Tread, side: Side) {
	return t.stand.on[side === 'L' ? 0 : 1] && t.stance.tuck <= 0.4
}

// Whether a foot stands too far from where it should, or too turned.
function isOff(t: Tread, foot: Foot, far: number, yaw: number) {
	return far > (t.isQuick ? 0.05 : 0.11) || Math.abs(wrap(foot.yaw - yaw)) > 0.65
}

export class Feet {
	private feet: Sided<Foot> = {L: new Foot(), R: new Foot()}
	// How far he sits lower because a foot stands far away.
	private low = 0

	reset() {
		this.feet = {L: new Foot(), R: new Foot()}
	}

	// One foot after the other, unless there is no time for that.
	private mayStep(t: Tread, side: Side) {
		if (Option.isSome(this.feet[side].going)) return false
		return (
			t.isQuick ||
			Option.match(this.feet[side === 'L' ? 'R' : 'L'].going, {
				onNone: Function.constTrue,
				onSome: going => going.u > 0.6
			})
		)
	}

	private place(t: Tread, side: Side) {
		const foot = this.feet[side]
		const tip = side === 'L' ? t.stance.lp : t.stance.rp
		const yaw = t.yaw + wayOf(side) * 0.24 + t.stance.hY * 0.25
		const hung = free(t, side)
		const under = ball(hung, yaw, tip)
		if (!stands(t, side)) {
			foot.isOn = false
			if (!t.stand.on[0] && !t.stand.on[1]) return hung
			return Tuple.make(hung[0], Number.max(hung[1], t.ground(hung[0], hung[2]) + hung[1] - under[1]), hung[2])
		}
		const want: Vec3 = [under[0], t.ground(under[0], under[2]), under[2]]
		if (!foot.isOn) foot.begin(t, want, yaw, tip)
		const far = apart(foot.at, want)
		if (!t.isRunning && this.mayStep(t, side) && isOff(t, foot, far, yaw)) {
			foot.going = Option.some({from: foot.at, u: 0, yaw: foot.yaw})
		}
		if (t.isRunning && far > 0.22) foot.at = mix(foot.at, want, 1 - 0.22 / far)
		const isStepping = Option.isSome(foot.going)
		const lift = foot.stepOver(t, want, yaw)
		foot.at = [foot.at[0], isStepping ? foot.at[1] : lerp(foot.at[1], want[1], 0.5), foot.at[2]]
		return add(ball(foot.at, foot.yaw, tip, -1), [0, lift, 0])
	}

	step(t: Tread) {
		const at = {L: this.place(t, 'L'), R: this.place(t, 'R')}
		for (const side of Side.literals) this.feet[side].last = Option.some(at[side])
		return at
	}

	// Which way the sole lies.
	sole(t: Tread, side: Side) {
		const tip = side === 'L' ? t.stance.lp : t.stance.rp
		if (stands(t, side)) return turned([0, 0, 0], this.feet[side].yaw, tip, 0)
		const way = turned([0, 0, 0], wayOf(side) * 0.24, tip, 0)
		return {at: way.at, x: toward(t.root, way.x), y: toward(t.root, way.y), z: toward(t.root, way.z)}
	}

	sit(t: Tread, at: Sided<Vec3>) {
		const need = pipe(
			Side.literals,
			Array.map(side => {
				if (!stands(t, side)) return 0
				const hip = hipOf(t.trunk.hips, side)
				const long = LEG * 2 * 0.992
				const span = apart(hip, at[side])
				return hip[1] - at[side][1] - Math.sqrt(Number.max(0.02, long * long - span * span))
			}),
			Array.prepend(0),
			Array.max(Order.Number)
		)
		this.low = need > this.low ? need : Number.max(need, this.low - t.dt * 1.2)
		return Number.min(0.35, this.low)
	}
}
