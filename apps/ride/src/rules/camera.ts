// The camera. Pure numbers, so it can be tried without a picture. mode 1: lock only when pressed. mode 2: locks when the fight starts, the button lets go.
import {Array, Function, Number, Option, Order, Predicate, Schema, Tuple, pipe} from 'effect'

import {boxPoint} from './hits.ts'
import type {OrientedBox} from './hits.ts'
import {add, clamp, damp, dot, sub, fx, fz, hyp2, lerp, rx, rz, smooth, wrap} from './math.ts'
import type {Vec3} from './math.ts'
import type {Fighter, Sim} from './sim.ts'

import {HALF} from '#places/place.ts'

// Radians a second, never more by itself.
const FAST = 3.4
// How wide the eye is lying down.
const WIDE = 44
// The eye keeps this far from every wall.
const ROOM = 0.3

export type CameraMode = typeof CameraMode.Type
const CameraMode = Schema.Literals([1, 2])

export type CameraTarget = {readonly s: string; readonly x: number; readonly y: number; readonly z: number}

export type LookDelta = {readonly x: number; readonly y: number}

// How far a look from `from` along `way` goes before it is in a wall: 1 when it is free.
function freeWay(walls: readonly OrientedBox[], from: Vec3, way: Vec3) {
	return Array.reduce(walls, 1, (most: number, wall) => {
		const off = sub(from, wall.c)
		const span = Array.reduce(
			[
				[wall.W, wall.w],
				[wall.A, wall.l],
				[wall.N, wall.t]
			] as const,
			{far: most, near: -1},
			(range, side) => {
				const at = dot(off, side[0])
				const by = dot(way, side[0])
				const half = side[1] + ROOM
				if (Math.abs(by) < 1e-6) return Math.abs(at) > half ? {far: -1, near: 0} : range
				const a = (-half - at) / by
				const b = (half - at) / by
				const out = Number.max(a, b)
				const into = Number.min(a, b)
				return {far: Number.min(range.far, out), near: Number.max(range.near, into)}
			}
		)
		// Whoever leans on it does not look through it.
		return span.near > 0 && span.near < span.far ? span.near : most
	})
}

// The street round the square stays where it is.
function floorAt(sim: Sim, x: number, z: number) {
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Ground.at queries terrain height, not Array.prototype.at.
	return Math.abs(x) > HALF || Math.abs(z) > HALF ? 0 : sim.ground.at(x, z)
}

function bossTopGoal(sim: Sim, th: number) {
	if (sim.boss.s === 'reel' && sim.boss.how !== 'ramp') return 3
	const bk = Option.getOrElse(sim.boss.k, Function.constant(''))
	if (
		sim.boss.s === 'blow' &&
		(bk === 'slam' || bk === 'late' || bk === 'crush' || bk === 'hook' || bk === 'drop') &&
		Option.exists(sim.boss.b, b => sim.boss.t < b.tell)
	) {
		return th > 0 ? 7.5 : 6.3
	}
	return 4.3
}

function targetHeight(sim: Sim, lock: Option.Option<CameraTarget>, target: CameraTarget, top: number) {
	if (target !== sim.boss && Option.isSome(lock)) return target.y + 0.8
	return sim.boss.s === 'dead' ? 2.4 + sim.boss.base : sim.boss.base + top
}

export class Camera {
	aim: Option.Option<number> = Option.none()
	auto = false
	away = 0
	back: Option.Option<CameraTarget> = Option.none()
	clear = 1
	d = 6.4
	dip = 0
	fov = WIDE
	free = false
	fresh = true
	gy = 0
	kx = 0
	ky = 0
	kz = 0
	lock: Option.Option<CameraTarget> = Option.none()
	mode: CameraMode = 2
	near = 1
	offP = 0
	offY = 0
	over = 0
	pit = 0
	pitch = 0.2
	pull = 1
	px = 0
	py = 1.4
	pz = 7
	quiet = 0
	room = 1
	roomT = 1
	scale = 1
	swing: Option.Option<number> = Option.none()
	thumb = false
	tilt = 0
	top = 4.3
	v = 0
	vp = 0
	vx = 0
	vy = 0
	vz = 0
	// Leaves and awnings: the eye may pass through them, but leaves them.
	veils: readonly OrientedBox[] = []
	walls: readonly OrientedBox[] = []
	want = 6.4
	x = 0
	y = 3
	yaw = Math.PI
	z = 14
	wide = 1

	constructor() {
		this.reset()
	}

	reset(yaw = Math.PI) {
		this.yaw = yaw
		this.pitch = 0.2
		this.v = 0
		this.vp = 0
		this.d = 6.4
		this.want = 6.4
		this.px = 0
		this.py = 1.4
		this.pz = 7
		this.offY = 0
		this.offP = 0
		this.quiet = 0
		this.lock = Option.none()
		this.free = false
		this.away = 0
		this.kx = 0
		this.ky = 0
		this.kz = 0
		this.vx = 0
		this.vy = 0
		this.vz = 0
		this.x = 0
		this.y = 3
		this.z = 14
		this.tilt = 0
		this.fov = WIDE
		this.dip = 0
		this.auto = false
		this.back = Option.none()
		this.fresh = true
		this.clear = 1
		this.wide = 1
		this.swing = Option.none()
		this.aim = Option.none()
		this.top = 4.3
		this.pit = 0
		this.gy = 0
		this.pull = 1
		this.over = 0
		this.near = 1
		this.room = 1
		this.roomT = 1
	}

	kick(x: number, y: number, z: number) {
		this.vx += x
		this.vy += y
		this.vz += z
	}

	toggle(sim: Sim, me: Fighter) {
		if (Option.isSome(this.lock)) {
			this.lock = Option.none()
			this.free = true
			return 'off'
		}
		const target = this.pick(sim, me)
		if (Option.isSome(target)) {
			this.lock = target
			this.free = false
			this.offY = 0
			this.offP = 0
			return 'on'
		}
		this.swing = Option.some(wrap(me.yaw))
		return 'turn'
	}

	pick(sim: Sim, me: Fighter, side = 0) {
		const lockX = Option.match(this.lock, {onNone: Function.constant(0), onSome: t => t.x})
		const lockZ = Option.match(this.lock, {onNone: Function.constant(0), onSome: t => t.z})
		const lockAngle = wrap(Math.atan2(lockX - this.x, lockZ - this.z) - this.yaw)
		const initial: {readonly cost: number; readonly target: Option.Option<CameraTarget>} = {
			cost: 1e9,
			target: Option.none()
		}
		return Array.reduce(sim.targets(me), initial, (best, o) => {
			const d = hyp2(o.x - me.x, o.z - me.z)
			if (d > 30) return best
			const a = wrap(Math.atan2(o.x - this.x, o.z - this.z) - this.yaw)
			if (side !== 0 && (Option.contains(this.lock, o) || Math.sign(-a + lockAngle) !== side)) return best
			const cost = Math.abs(a) * 6 + d * 0.2
			return cost < best.cost ? {cost, target: Option.some(o)} : best
		}).target
	}

	flick(sim: Sim, me: Fighter, side: number) {
		if (Option.isNone(this.lock)) return false
		return Option.match(this.pick(sim, me, side), {
			onNone: Function.constFalse,
			onSome: target => {
				this.choose(sim, target)
				return true
			}
		})
	}

	choose(sim: Sim, target: CameraTarget) {
		this.back = target === sim.boss ? Option.none() : Option.some(sim.boss)
		this.lock = Option.some(target)
	}

	private updateLock(dt: number, sim: Sim, me: Fighter, th: number) {
		const B = sim.boss
		if (th > 0) {
			this.free = false
			if (Option.isNone(this.lock) && B.alive) {
				this.lock = Option.some(B)
				this.offY = 0
				this.offP = 0
			}
		}
		if (this.mode === 2 && Option.isNone(this.lock) && !this.free && B.alive && B.s !== 'wait') {
			this.lock = Option.some(B)
			this.offY = 0
			this.offP = 0
		}
		Option.map(this.lock, T => {
			const d = hyp2(T.x - me.x, T.z - me.z)
			const runningAway = me.sprint && fx(me.yaw) * (T.x - me.x) + fz(me.yaw) * (T.z - me.z) < -0.5 * d && d > 9
			this.away = runningAway ? this.away + dt : 0
			// A foe is gone once it is away, a friend once he is up again.
			const isLeft = Array.some(sim.foes, f => f === T) ? T.s === 'away' : T.s !== 'down'
			const gone = T === B ? !B.alive : isLeft
			if (gone && T !== B && B.alive) {
				this.lock = Option.some(B)
			} else if (gone || d > 32 || (this.away > 1.6 && th === 0)) {
				if (this.away > 1.6) this.free = this.mode === 1 && th === 0
				this.lock = Option.none()
			}
		})
		if (me.s === 'down' && Option.contains(this.lock, me)) this.lock = Option.none()
		// oxlint-disable-next-line eslint/no-param-reassign -- Camera synchronizes Fighter.tgt lock state each frame.
		me.tgt = this.lock
	}

	private updatePivot(dt: number, me: Fighter, th: number) {
		const k = 1 - Math.exp(-14 * dt)
		if (this.fresh) {
			this.px = me.x
			this.pz = me.z
			this.py = me.y + 1.4
			this.fresh = false
		}
		const [midX, midZ] =
			th > 0
				? Option.match(this.lock, {
						onNone: () => Tuple.make(0, 0),
						onSome: target => {
							const rawQ = hyp2(target.x - me.x, target.z - me.z)
							const q = rawQ === 0 ? 1 : rawQ
							const scale = (Number.min(q * 0.3, 1.7) * th) / q
							return Tuple.make((target.x - me.x) * scale, (target.z - me.z) * scale)
						}
					})
				: Tuple.make(0, 0)
		this.px += (me.x + midX - this.px) * k
		this.pz += (me.z + midZ - this.pz) * k
		this.py = damp(this.py, me.y + 1.4, 7, dt)
	}

	private stepLockedOrbit(
		dt: number,
		sim: Sim,
		me: Fighter,
		look: LookDelta,
		params: {readonly d: number; readonly hand: boolean; readonly th: number; readonly to: number}
	) {
		this.swing = Option.none()
		this.offY = params.hand ? clamp(this.offY - look.x * 0.45, -0.5, 0.5) : damp(this.offY, 0, 3, dt)
		this.offP = params.hand ? clamp(this.offP + look.y * 0.45, -0.25, 0.45) : damp(this.offP, 0, 3, dt)
		const side = (0.16 - 0.07 * params.th) * smooth(1.5, 5, params.d)
		const e = wrap(params.to + side + this.offY - this.yaw)
		const near = Number.max(smooth(0.3, 2.2, params.d), params.th * 0.5)
		const out = Math.abs(e) > 0.85 ? 1.12 : 1
		const airCalm = params.th > 0 ? 0.6 : 0.4
		const calm = me.ground ? 1 : airCalm
		const wv = clamp(e * 7.5 * lerp(0.3, 1, near) * calm, -FAST * out * calm, FAST * out * calm)
		this.v = damp(this.v, wv, 13, dt)
		this.yaw = wrap(this.yaw + this.v * dt)
		const basePitch = lerp(0.32, 0.15, smooth(1.5, 8, params.d)) + this.offP
		const rushZoom =
			sim.boss.s === 'blow' && Option.exists(sim.boss.b, b => Predicate.isNotUndefined(b.speed)) ? 1.2 : 0
		const baseWant = lerp(6.1, 5, smooth(1.5, 7, params.d)) + rushZoom + (this.top - 4.3) * 0.7
		if (params.th > 0) {
			return {
				pitch: lerp(basePitch, lerp(0.46, 0.35, smooth(1.5, 8, params.d)), params.th),
				want: baseWant + 2.1 * params.th
			}
		}
		return {pitch: basePitch, want: baseWant}
	}

	private stepFreeOrbit(
		dt: number,
		sim: Sim,
		me: Fighter,
		look: LookDelta,
		params: {readonly d: number; readonly hand: boolean; readonly to: number}
	) {
		const B = sim.boss
		if (params.hand) {
			this.yaw = wrap(this.yaw - look.x)
			this.pitch = clamp(this.pitch + look.y, -0.35, 1.1)
			this.v = 0
			this.swing = Option.none()
		} else {
			Option.match(this.swing, {
				onNone: () => {
					const sp = hyp2(me.vx, me.vz)
					const help = smooth(0.7, 1.7, this.quiet)
					const runTurn =
						sp > 2 && me.s === 'free' ? clamp(wrap(Math.atan2(me.vx, me.vz) - this.yaw), -1.3, 1.3) * 0.75 : 0
					const e = wrap(params.to - this.yaw)
					const bossTurn = B.alive && B.s !== 'wait' && params.d < 13 && Math.abs(e) > 0.5 ? clamp(e, -1, 1) * 0.8 : 0
					this.v = damp(this.v, (runTurn + bossTurn) * help, 5, dt)
					this.yaw = wrap(this.yaw + this.v * dt)
					if (this.quiet > 2) this.pitch = damp(this.pitch, 0.22, 0.6, dt)
				},
				onSome: swingYaw => {
					const e = wrap(swingYaw - this.yaw)
					this.v = damp(this.v, clamp(e * 7, -FAST, FAST), 14, dt)
					this.yaw = wrap(this.yaw + this.v * dt)
					if (Math.abs(e) < 0.03) this.swing = Option.none()
				}
			})
		}
		this.offY = 0
		this.offP = 0
		return {pitch: this.pitch, want: 5.4 + (B.alive && B.s !== 'wait' ? 1 - smooth(4, 10, params.d) : 0) * 1.2}
	}

	private updatePit(dt: number, sim: Sim, me: Fighter) {
		const up = Number.sumAll(
			Array.map(Array.range(0, 7), i => {
				const a = (i * Math.PI) / 4
				const x = me.x + Math.sin(a) * 4.5
				const z = me.z + Math.cos(a) * 4.5
				if (Math.abs(x) > 15 || Math.abs(z) > 15) return 1
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Ground.at queries terrain height, not Array.prototype.at.
				return clamp((sim.ground.at(x, z) - me.y) / 1.6, 0, 1)
			})
		)
		const groundedPit = me.y < -0.5 ? smooth(0.2, 0.65, up / 8) : 0
		this.pit = damp(this.pit, me.ground ? groundedPit : this.pit, 3, dt)
	}

	private resolveOcclusion(dt: number, sim: Sim, me: Fighter) {
		const sampleGround = (f: number) => floorAt(sim, lerp(this.px, this.x, f), lerp(this.pz, this.z, f)) + 0.35

		const H = Number.decrement(this.py)
		const free = pipe(
			Array.range(3, 12),
			Array.findFirst(i => {
				const f = i / 12
				return sampleGround(f) > lerp(H, this.y, f) ? Option.some(Number.max(0.72, f - 0.1)) : Option.none()
			}),
			Option.getOrElse(Function.constant(1))
		)
		this.pull = damp(this.pull, free, free < this.pull ? 16 : 2.5, dt)
		this.x = lerp(this.px, this.x, this.pull)
		this.z = lerp(this.pz, this.z, this.pull)
		this.y = lerp(this.py + 0.2, this.y, this.pull)
		const ceilY = Number.max(this.y, me.y + 11.5)
		const need = pipe(
			Array.range(3, 24),
			Array.map(i => Number.min(ceilY, H + (sampleGround(i / 24) - H) / (i / 24))),
			Array.prepend(this.y),
			Array.max(Order.Number)
		)
		this.over = damp(this.over, need - this.y, need - this.y > this.over ? 18 : 3, dt)
		this.y += this.over
		const rawD = hyp2(this.x - me.x, this.z - me.z)
		const D = rawD === 0 ? 1 : rawD
		const ux = (this.x - me.x) / D
		const uz = (this.z - me.z) / D
		const head = me.y + 0.6
		const q =
			pipe(
				Array.makeBy(D > 0.3 ? Math.ceil((D - 0.3) / 0.1) : 0, i => 0.3 + i * 0.1),
				Array.map(w => {
					const h = floorAt(sim, me.x + ux * w, me.z + uz * w) + 0.25 - head
					return h > 0 ? Number.clamp(((this.y - head) * w) / h, {maximum: D, minimum: 0.8}) : D
				}),
				Array.prepend(D),
				Array.min(Order.Number)
			) / D
		this.near = damp(this.near, q, q < this.near ? 14 : 2.5, dt)
		this.x = me.x + ux * D * this.near
		this.z = me.z + uz * D * this.near
	}

	// A house or a post behind you: the eye comes nearer and climbs, so that you still see over yourself. It glides there past a thin post, and jumps only out of what it would stand in.
	private keepOut(dt: number, me: Fighter) {
		const from: Vec3 = [me.x, me.y + 1.3, me.z]
		const all = [...this.walls, ...this.veils]
		const wall = freeWay(all, from, sub([this.x, this.y, this.z], from))
		this.wide = damp(this.wide, wall, wall < this.wide ? 18 : 2.5, dt)
		// Over his shoulder at last, never straight down on him.
		const high = lerp(from[1] + 1.4, this.y, this.wide)
		const way = sub([lerp(me.x, this.x, this.wide), high, lerp(me.z, this.z, this.wide)], from)
		const clear = freeWay(all, from, way)
		this.clear = damp(this.clear, clear, clear < this.clear ? 18 : 2.5, dt)
		const eye = add(from, way, this.clear)
		if (Array.some(this.walls, box => boxPoint(box, eye) < 0.1)) {
			this.clear = Number.min(this.clear, freeWay(this.walls, from, way))
		}
		const at = add(from, way, this.clear)
		this.x = at[0]
		this.y = at[1]
		this.z = at[2]
	}

	private updateAim(
		dt: number,
		sim: Sim,
		me: Fighter,
		params: {readonly c: number; readonly high: number; readonly p: number; readonly th: number}
	) {
		const B = sim.boss
		const defaultAim =
			-Math.atan2(Math.sin(params.p) * this.d * this.pull + this.over, params.c * this.d * this.pull * this.near) + 0.1
		const aim = Option.match(this.lock, {
			onNone: () => defaultAim,
			onSome: T => {
				const f = Number.max(1.5, (T.x - this.x) * fx(this.yaw) + (T.z - this.z) * fz(this.yaw))
				const a = Math.atan2(params.high - this.y, f)
				const footY = (params.th > 0 ? Number.min(me.y, lerp(me.y, B.base, 0.85)) : me.y) + 0.1 - this.y
				const footForward =
					params.th > 0
						? Number.clamp((me.x - this.x) * fx(this.yaw) + (me.z - this.z) * fz(this.yaw), {maximum: f, minimum: 2})
						: Number.max(0.5, this.d * params.c * this.pull * this.near)
				const b = Math.atan2(footY, footForward)
				const H2 = (this.fov * Math.PI) / 360
				const half = H2 * 0.86
				const midAim = (a + b) / 2
				this.room = damp(this.room, clamp(((a - b) / (2 * half)) * 1.04, 1, 1.6), 6, dt)
				if (params.th > 0) {
					const low = 0.2 * params.th
					const span = Math.atan(0.84 * Math.tan(H2)) + Math.atan(low * Math.tan(H2))
					this.roomT = damp(this.roomT, clamp(((a - b) / span) * 1.03, 1, 1.5), 6, dt)
					this.room = this.roomT
					const thumbAim = lerp(midAim, b + Math.atan(low * Math.tan(H2)), params.th)
					const over = a - thumbAim - Math.atan(0.9 * Math.tan(H2))
					return over > 0 ? thumbAim + over : thumbAim
				}
				return midAim - b > half ? b + half : midAim
			}
		})
		// However tall the door is held, you stay in the picture.
		const ahead = Number.max(0.05, (me.x - this.x) * fx(this.yaw) + (me.z - this.z) * fz(this.yaw))
		const own = Math.atan2(me.y + (me.s === 'down' ? 0.3 : 0.9) - this.y, ahead)
		const edge = (this.fov * Math.PI) / 360
		function kept(angle: number, part: number) {
			return clamp(clamp(angle, own - edge * part, own + edge * part), -1.5, 0.7)
		}
		const clampedAim = kept(aim, 0.72)
		this.aim = Option.some(
			Option.match(this.aim, {
				onNone: () => clampedAim,
				onSome: prev => kept(damp(prev, clampedAim, Option.isSome(this.lock) ? 7 : 16, dt), 0.88)
			})
		)
	}

	step(dt: number, sim: Sim, me: Fighter, look: LookDelta, tall: number) {
		const th = this.thumb ? 0.35 + 0.65 * tall : 0
		const hand = Math.abs(look.x) + Math.abs(look.y) > 1e-5
		this.quiet = hand ? 0 : this.quiet + dt
		this.updateLock(dt, sim, me, th)
		this.updatePivot(dt, me, th)
		const target = Option.getOrElse(this.lock, () => sim.boss)
		const X = target.x - this.px
		const Z = target.z - this.pz
		const d = hyp2(X, Z)
		const to = Math.atan2(X, Z)
		this.top = damp(this.top, bossTopGoal(sim, th), th > 0 ? 11 : 6, dt)
		const high = targetHeight(sim, this.lock, target, this.top)
		const orbit = Option.isSome(this.lock)
			? this.stepLockedOrbit(dt, sim, me, look, {d, hand, th, to})
			: this.stepFreeOrbit(dt, sim, me, look, {d, hand, to})
		this.updatePit(dt, sim, me)
		const pitch = lerp(orbit.pitch, Number.max(orbit.pitch, 0.95), this.pit)
		const want =
			((orbit.want + 2.6 * this.pit) * (Option.isSome(this.lock) ? this.room : 1) +
				(me.s === 'down' ? 1 : 0) +
				tall * (th > 0 ? 0.6 : 1.6)) *
			this.scale
		if (Option.isSome(this.lock)) this.pitch = damp(this.pitch, pitch, 4, dt)
		this.d = damp(this.d, want, want < this.d ? 4 : 3.2, dt)
		this.vx += (-this.kx * 420 - this.vx * 26) * dt
		this.kx += this.vx * dt
		this.vy += (-this.ky * 420 - this.vy * 26) * dt
		this.ky += this.vy * dt
		this.vz += (-this.kz * 420 - this.vz * 26) * dt
		this.kz += this.vz * dt
		const p = clamp(this.pitch, -0.35, 1.25)
		const c = Math.cos(p)
		this.x = this.px - fx(this.yaw) * c * this.d
		this.z = this.pz - fz(this.yaw) * c * this.d
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Ground.at queries terrain height, not Array.prototype.at.
		this.gy = damp(this.gy, sim.ground.at(clamp(this.x, -15, 15), clamp(this.z, -15, 15)), 10, dt)
		this.y = Number.max(this.gy + 0.4, this.py + 0.2 + Math.sin(p) * this.d)
		this.resolveOcclusion(dt, sim, me)
		this.keepOut(dt, me)
		this.updateAim(dt, sim, me, {c, high, p, th})
		// Standing up it sees this much more.
		this.fov = WIDE + 14 * tall
		return this
	}

	get aimValue() {
		return Option.getOrElse(this.aim, Function.constant(-0.2))
	}

	see(x: number, y: number, z: number, aspect: number) {
		const X = x - this.x
		const Y = y - this.y
		const Z = z - this.z
		const f0 = X * fx(this.yaw) + Z * fz(this.yaw)
		const r = X * rx(this.yaw) + Z * rz(this.yaw)
		const aim: number = this.aimValue
		const c = Math.cos(aim)
		const s = Math.sin(aim)
		const f = f0 * c + Y * s
		const u = Y * c - f0 * s
		const t = Math.tan((this.fov * Math.PI) / 360)
		return {f, x: r / (f * t * aspect), y: u / (f * t)}
	}
}
