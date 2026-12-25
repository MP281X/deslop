// How a person moves, without a picture. The fight and future places share this one file.
import {Array, Function, Number, Option, Schema, String} from 'effect'

import {clamp, fx, fz, hyp2, hyp3, wrap} from './math.ts'

export const MOVE = {
	back: {v: 4.2, vy: 12.6},
	belly: 0.45,
	blade: {far: 3, hang: 0.95, home: 1.15, out: 0.16, r: 1.1, vy: 10.2},
	dive: {more: 2, v: 11.5, vy: 2.6},
	down: 27,
	high: {late: 0.3, vy: 13.6},
	jump: [8.4, 9.9, 12.4] as const,
	long: {g: 0.78, v: 13, vy: 6.9},
	need: [0, 4, 5.5] as const,
	pound: {hang: 0.12, v: 24},
	run: 9.4,
	slide: {dur: 0.42, from: 0.1, v: 12.5},
	step: 1 / 120,
	timed: 0.17,
	top: 17,
	up: 21,
	walk: 6.4,
	wall: {late: 0.16, slow: 4.2, v: 7, vy: 9}
} as const

export type WallTouch = {readonly id: string | number; readonly nx: number; readonly nz: number}

export type ThrownBlade = {
	X: number
	Y: number
	Z: number
	cut: boolean
	t: number
	x: number
	x0: number
	y: number
	y0: number
	z: number
	z0: number
}

export type MoveTrick = typeof MoveTrick.Type
const MoveTrick = Schema.Literals([
	'',
	'back',
	'bounce',
	'dive',
	'high',
	'jump',
	'jump2',
	'jump3',
	'long',
	'pound',
	'wall'
])

export type MoveState = {
	blade: Option.Option<ThrownBlade>
	cling: boolean
	land: number
	n: number
	pound: number
	slick: number
	trick: MoveTrick
	used: boolean
	wall: Option.Option<WallTouch>
	wallT: number
}

export type MoveBody = {
	readonly mv: MoveState
	vx: number
	vy: number
	vz: number
	x: number
	y: number
	yaw: number
	z: number
}

export type MoveAction = typeof MoveAction.Type
const MoveAction = Schema.Literals(['dodge', 'heavy', 'jump', 'take'])

type JumpOrigin = typeof JumpOrigin.Type
const JumpOrigin = Schema.Literals(['', 'back', 'slide'])

type BladeFlight = typeof BladeFlight.Type
const BladeFlight = Schema.Literals(['', 'home', 'step'])

type MoverState = typeof MoverState.Type
const MoverState = Schema.Literals(['free', 'pound', 'slide'])

export type MoveInputOptions = {
	readonly low?: boolean
	readonly mx: number
	readonly mz: number
	readonly press?: readonly MoveAction[]
	readonly run?: boolean
}

export type MoveWallHit = WallTouch & {readonly x: number; readonly z: number}

export type MoveWorld = {
	readonly at: (x: number, z: number, y: number) => number
	readonly wall: (x: number, y: number, z: number, r: number) => Option.Option<MoveWallHit>
}

export type MoveEvent = {readonly t: string; readonly v: Option.Option<number | string>}

function setVelocity(body: MoveBody, vx: number, vz: number) {
	// oxlint-disable-next-line eslint/no-param-reassign -- MoveBody velocity is updated in place at 120Hz without per-tick allocation.
	body.vx = vx
	// oxlint-disable-next-line eslint/no-param-reassign -- MoveBody velocity is updated in place at 120Hz without per-tick allocation.
	body.vz = vz
}

function setVerticalSpeed(body: MoveBody, vy: number) {
	// oxlint-disable-next-line eslint/no-param-reassign -- MoveBody vertical speed is updated in place at 120Hz.
	body.vy = vy
}

function setYaw(body: MoveBody, yaw: number) {
	// oxlint-disable-next-line eslint/no-param-reassign -- MoveBody yaw is updated in place at 120Hz.
	body.yaw = yaw
}

function head(body: MoveBody, yaw: number, v: number) {
	setVelocity(body, fx(yaw) * v, fz(yaw) * v)
}

function steerTurnRate(flags: {readonly ground: boolean; readonly slick: boolean}) {
	if (!flags.ground) return 2.6
	return flags.slick ? 3 : 7
}

function steerDrag(flags: {
	readonly against: boolean
	readonly ground: boolean
	readonly hasStick: boolean
	readonly slick: boolean
}) {
	if (flags.against) return flags.ground ? 46 : 16
	if (!flags.ground) return flags.hasStick ? 1.2 : 4
	if (flags.slick) return 7
	return flags.hasStick ? 11 : 42
}

export function fresh(): MoveState {
	return {
		blade: Option.none(),
		cling: false,
		land: 9,
		n: 0,
		pound: 0,
		slick: 0,
		trick: '',
		used: false,
		wall: Option.none(),
		wallT: 9
	}
}

// What speed is worth in a blow: 1 at a run, up to 2. Falling counts too.
export function force(body: MoveBody, fall = 0) {
	return 1 + clamp((hyp3(body.vx, body.vz, Number.min(0, body.vy) * fall) - MOVE.walk) / 9)
}

export function tick(
	body: MoveBody,
	dt: number,
	// oxlint-disable-next-line @deslop/lint/no-boolean-parameter -- External caller sim.ts passes ground as a positional boolean.
	ground: boolean
) {
	const mv: MoveState = body.mv
	mv.wallT += dt
	if (!ground) return
	mv.land += dt
	if (mv.land > 0.03 && mv.trick !== 'dive') mv.trick = ''
	if (mv.land > MOVE.timed) mv.n = 0
	mv.slick -= dt
	mv.pound -= dt
	if (mv.slick <= 0 && mv.trick === 'dive') mv.trick = ''
}

// The stick against the speed you have: below running speed it obeys at once; above it you keep what you earned and only bend it.
export function steer(
	body: MoveBody,
	mx: number,
	mz: number,
	// oxlint-disable-next-line @deslop/lint/no-boolean-parameter -- External caller sim.ts passes run as a positional boolean.
	run: boolean,
	dt: number,
	// oxlint-disable-next-line @deslop/lint/no-boolean-parameter -- External caller sim.ts passes ground as a positional boolean.
	ground: boolean
) {
	const s = hyp2(body.vx, body.vz)
	const stick = hyp2(mx, mz)
	const top = run ? MOVE.run : MOVE.walk
	const slick = ground && body.mv.slick > 0
	if (s > top + 0.05 || slick) {
		const hasStick = stick > 0.2
		const angle = hasStick ? wrap(Math.atan2(mx, mz) - Math.atan2(body.vx, body.vz)) : 0
		const against = hasStick && Math.abs(angle) > 2
		const turn = steerTurnRate({ground, slick}) * dt
		head(
			body,
			Math.atan2(body.vx, body.vz) + (against ? 0 : clamp(angle, -turn, turn)),
			Number.clamp(s - steerDrag({against, ground, hasStick, slick}) * dt, {maximum: MOVE.top, minimum: 0})
		)
		return
	}
	const k = 1 - Math.exp(-(ground ? 16 : 4.5) * dt)
	setVelocity(body, body.vx + (mx * top - body.vx) * k, body.vz + (mz * top - body.vz) * k)
}

export function pull(body: MoveBody) {
	return (body.vy < 0 ? MOVE.down : MOVE.up) * (body.mv.trick === 'long' ? MOVE.long.g : 1)
}

function isReverseJump(from: JumpOrigin, s: number, stick: number, mx: number, mz: number, body: MoveBody) {
	return (
		from === 'back' || (s > 5 && stick > 0.5 && Math.abs(wrap(Math.atan2(mx, mz) - Math.atan2(body.vx, body.vz))) > 2.2)
	)
}

function jumpBackYaw(from: JumpOrigin, s: number, yaw: number, body: MoveBody) {
	if (from !== 'back') return yaw
	return s > 1 ? Math.atan2(body.vx, body.vz) : body.yaw + Math.PI
}

// Jump off the ground. from: 'slide' (out of a slide), 'back' (away from where you look, or against your run), else by timing.
export function jump(
	body: MoveBody,
	mx: number,
	mz: number,
	from: JumpOrigin = '',
	base: number = MOVE.jump[0]
): MoveTrick {
	const mv: MoveState = body.mv
	const s = hyp2(body.vx, body.vz)
	const stick = hyp2(mx, mz)
	const yaw = stick > 0.2 ? Math.atan2(mx, mz) : Math.atan2(body.vx, body.vz)
	mv.wall = Option.none()
	mv.used = false
	mv.slick = 0
	if (mv.pound > 0) {
		mv.pound = 0
		mv.n = 0
		setVerticalSpeed(body, MOVE.high.vy)
		mv.land = 9
		mv.trick = 'high'
		return mv.trick
	}
	if (from === 'slide') {
		mv.n = 0
		head(
			body,
			stick > 0.2 ? yaw : Math.atan2(body.vx, body.vz),
			Number.clamp(Number.increment(s), {maximum: MOVE.top, minimum: MOVE.long.v})
		)
		setVerticalSpeed(body, MOVE.long.vy)
		mv.land = 9
		mv.trick = 'long'
		return mv.trick
	}
	if (isReverseJump(from, s, stick, mx, mz, body)) {
		mv.n = 0
		head(body, jumpBackYaw(from, s, yaw, body), MOVE.back.v)
		setVerticalSpeed(body, MOVE.back.vy)
		mv.land = 9
		mv.trick = 'back'
		return mv.trick
	}
	const need = MOVE.need[mv.n] ?? 0
	mv.n = mv.land < MOVE.timed && mv.n > 0 && mv.n < 3 && s > need ? Number.increment(mv.n) : 1
	setVerticalSpeed(body, base + (MOVE.jump[Number.decrement(mv.n)] ?? MOVE.jump[0]) - MOVE.jump[0])
	if (stick > 0.2) head(body, yaw, Number.max(MOVE.walk * Number.min(1, stick), s) + (mv.n > 1 ? 0.9 : 0))
	mv.land = 9
	const tricks = ['jump', 'jump2', 'jump3'] as const
	mv.trick = tricks[Number.decrement(mv.n)] ?? 'jump'
	return mv.trick
}

// Touching something upright: nx, nz points away from it.
export function touch(body: MoveBody, nx: number, nz: number, id: string | number = 0) {
	const mv: MoveState = body.mv
	mv.wall = Option.some({id, nx, nz})
	mv.wallT = 0
}

export function wallJump(body: MoveBody) {
	const mv: MoveState = body.mv
	return Option.exists(mv.wall, w => {
		if (mv.wallT > MOVE.wall.late) return false
		const along = body.vx * -w.nz + body.vz * w.nx
		setVelocity(body, w.nx * MOVE.wall.v - w.nz * along, w.nz * MOVE.wall.v + w.nx * along)
		setVerticalSpeed(body, MOVE.wall.vy)
		setYaw(body, Math.atan2(body.vx, body.vz))
		mv.wall = Option.none()
		mv.n = 0
		mv.used = false
		mv.trick = 'wall'
		return true
	})
}

export function dive(body: MoveBody, mx: number, mz: number) {
	const mv: MoveState = body.mv
	if (mv.used) return false
	mv.used = true
	const yaw = hyp2(mx, mz) > 0.2 ? Math.atan2(mx, mz) : body.yaw
	head(body, yaw, Number.clamp(hyp2(body.vx, body.vz) + MOVE.dive.more, {maximum: MOVE.top, minimum: MOVE.dive.v}))
	setVerticalSpeed(body, MOVE.dive.vy)
	setYaw(body, yaw)
	mv.trick = 'dive'
	return true
}

export function landed(body: MoveBody) {
	const mv: MoveState = body.mv
	mv.land = 0
	mv.used = false
	if (mv.trick === 'dive') mv.slick = MOVE.belly
	if (mv.trick === 'high' || mv.trick === 'back' || mv.trick === 'long' || mv.trick === 'wall') mv.n = 1
	if (mv.trick === 'jump3') mv.n = 0
	if (mv.n === 0 && mv.trick !== 'jump3') mv.n = 1
}

// The weapon as a step in the air: out, it hangs and spins, your feet on it throw you up and it is yours again.
export function throwBlade(body: MoveBody) {
	const mv: MoveState = body.mv
	if (Option.isSome(mv.blade)) return false
	const sp = hyp2(body.vx, body.vz)
	const yaw = sp > 3 ? Math.atan2(body.vx, body.vz) : body.yaw
	const boost = sp * 0.25
	mv.blade = Option.some({
		X: body.x + fx(yaw) * (MOVE.blade.far + boost),
		Y: body.y - 0.15 + Number.min(0, body.vy) * 0.12,
		Z: body.z + fz(yaw) * (MOVE.blade.far + boost),
		cut: false,
		t: 0,
		x: body.x,
		x0: body.x,
		y: body.y + 0.5,
		y0: body.y + 0.5,
		z: body.z,
		z0: body.z
	})
	return true
}

export function flyBlade(body: MoveBody, dt: number, who: MoveBody = body): BladeFlight {
	const mv: MoveState = body.mv
	return Option.match(mv.blade, {
		onNone: Function.constant('' satisfies BladeFlight),
		onSome: b => {
			if (who === body) {
				// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade advances in place so sim.ts sweeps previous-to-next position.
				b.t += dt
				const k = clamp(b.t / MOVE.blade.out)
				const h = clamp((b.t - MOVE.blade.hang) / (MOVE.blade.home - MOVE.blade.hang))
				const e = 1 - (1 - k) ** 2
				// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade position updates in place for 120Hz collision sweeps.
				b.x = b.x0 + (b.X - b.x0) * e
				// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade position updates in place for 120Hz collision sweeps.
				b.y = b.y0 + (b.Y - b.y0) * e
				// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade position updates in place for 120Hz collision sweeps.
				b.z = b.z0 + (b.Z - b.z0) * e
				if (h > 0) {
					// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade return interpolation updates in place for collision sweeps.
					b.x += (body.x - b.x) * h
					// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade return interpolation updates in place for collision sweeps.
					b.y += (Number.increment(body.y) - b.y) * h
					// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade return interpolation updates in place for collision sweeps.
					b.z += (body.z - b.z) * h
				}
				if (h >= 1) {
					mv.blade = Option.none()
					return 'home'
				}
			}
			if (
				b.t > 0.12 &&
				b.t < MOVE.blade.hang + 0.06 &&
				hyp2(who.x - b.x, who.z - b.z) < MOVE.blade.r &&
				who.y - b.y > -0.8 &&
				who.y - b.y < 0.75 &&
				who.vy < 3
			) {
				setVerticalSpeed(who, MOVE.blade.vy)
				const whoMv: MoveState = who.mv
				whoMv.trick = 'bounce'
				whoMv.used = false
				whoMv.n = 0
				if (who === body) {
					mv.blade = Option.none()
				} else {
					// oxlint-disable-next-line eslint/no-param-reassign -- ThrownBlade timer jumps to hang phase in place after ally bounce.
					b.t = Number.max(b.t, MOVE.blade.hang)
				}
				return 'step'
			}
			return ''
		}
	})
}

// A whole person for a place without a fight.
export class Mover implements MoveBody {
	readonly W: MoveWorld
	readonly mv: MoveState = fresh()
	readonly r = 0.34
	ev: readonly MoveEvent[] = []
	ground = true
	s: MoverState = 'free'
	t = 0
	vx = 0
	vy = 0
	vz = 0
	x: number
	y: number
	yaw: number
	z: number

	private bk = false
	private buf: Option.Option<MoveAction> = Option.none()
	private bufT = 0
	private dir = 0
	private late = 0
	private v0 = 0

	constructor(world: MoveWorld, x = 0, y = 0, z = 0, yaw = 0) {
		this.W = world
		this.x = x
		this.y = y
		this.z = z
		this.yaw = yaw
	}

	private go(state: MoverState) {
		this.s = state
		this.t = 0
	}

	private say(t: string, v: Option.Option<number | string> = Option.none()) {
		this.ev = [...this.ev, {t, v}]
	}

	step(dt: number, input: MoveInputOptions) {
		const n = Number.max(1, Math.ceil(dt / MOVE.step - 0.01))
		for (const i of Array.range(0, Number.decrement(n))) this.one(dt / n, input, {first: i === 0})
	}

	private stepHorizontal(dt: number, input: MoveInputOptions, flags: {readonly onGround: boolean}) {
		if (this.s === 'slide') {
			const k = clamp(this.t / MOVE.slide.dur)
			head(this, this.dir, Number.max(this.v0 * (1 - k * k * 0.5), 0))
			if (this.t > MOVE.slide.dur) {
				this.mv.slick = 0.12
				this.go('free')
			}
			return
		}
		if (this.s === 'pound') {
			this.vx *= 0.9
			this.vz *= 0.9
			this.vy = this.t < MOVE.pound.hang ? 1 : -MOVE.pound.v
			return
		}
		steer(this, input.mx, input.mz, input.run === true, dt, flags.onGround)
		const stick = hyp2(input.mx, input.mz)
		const sp = hyp2(this.vx, this.vz)
		const want = this.mv.slick > 0 || sp > MOVE.run ? Math.atan2(this.vx, this.vz) : Math.atan2(input.mx, input.mz)
		if (
			(stick > 0.1 || this.mv.slick > 0) &&
			(flags.onGround || (this.mv.trick !== 'back' && this.mv.trick !== 'long' && this.mv.trick !== 'dive'))
		) {
			this.yaw = wrap(this.yaw + wrap(want - this.yaw) * (1 - Math.exp(-(flags.onGround ? 18 : 6) * dt)))
		}
	}

	private stepVertical(dt: number, input: MoveInputOptions, flags: {readonly onGround: boolean}) {
		if (this.s !== 'pound') {
			const lowCut = input.low === true && this.vy > 3 && (this.mv.trick === 'jump' || this.mv.trick === 'jump2')
			this.vy -= pull(this) * (lowCut ? 2 : 1) * dt
			this.mv.cling =
				!flags.onGround &&
				Option.exists(
					this.mv.wall,
					w => this.mv.wallT < 0.05 && this.vy < 0 && input.mx * w.nx + input.mz * w.nz < -0.3
				)
			if (this.mv.cling) this.vy = Number.max(this.vy, -MOVE.wall.slow)
		}
		const was = this.y
		this.y += this.vy * dt
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- MoveWorld.at queries terrain height, not Array.prototype.at.
		const f = this.W.at(this.x, this.z, Number.max(was, this.y))
		if (flags.onGround && this.vy <= 0 && this.y - f < 0.4 && this.s !== 'pound') this.y = f
		if (this.y <= f) {
			const v = this.vy
			this.y = f
			this.vy = 0
			if (!this.ground) this.onLand(v)
			this.ground = true
		} else {
			this.ground = false
		}
	}

	private onLand(v: number) {
		landed(this)
		if (this.s === 'pound') {
			this.mv.pound = MOVE.high.late
			this.mv.trick = ''
			this.go('free')
			this.say('pound', Option.some(v))
		} else {
			this.say('land', Option.some(v))
		}
	}

	private one(dt: number, input: MoveInputOptions, options: {readonly first: boolean}) {
		const g = this.ground
		this.t += dt
		this.bufT -= dt
		this.late = g ? 0.09 : this.late - dt
		tick(this, dt, g)
		if (options.first) {
			for (const a of input.press ?? []) {
				this.buf = Option.some(a)
				this.bufT = 0.16
			}
		}
		if (this.bufT > 0 && Option.exists(this.buf, action => this.act(action, input))) {
			this.buf = Option.none()
		}
		const onGround = this.ground
		this.stepHorizontal(dt, input, {onGround})
		this.x += this.vx * dt
		this.z += this.vz * dt
		Option.map(this.W.wall(this.x, this.y, this.z, this.r), w => {
			this.x = w.x
			this.z = w.z
			const into = this.vx * w.nx + this.vz * w.nz
			if (into < 0) {
				if (into < -9 && onGround && this.s === 'slide') this.go('free')
				this.vx -= w.nx * into
				this.vz -= w.nz * into
			}
			touch(this, w.nx, w.nz, w.id)
		})
		this.stepVertical(dt, input, {onGround})
		const b = flyBlade(this, dt)
		if (b === 'step') {
			if (this.s === 'pound') this.go('free')
			this.say('bounce')
		} else if (String.isNonEmpty(b)) {
			this.say('home')
		}
	}

	private actJump(input: MoveInputOptions, ctx: {readonly grounded: boolean; readonly stick: number}) {
		if (this.s === 'pound') return false
		if (ctx.grounded) {
			if (this.s === 'slide' && this.t < MOVE.slide.from) return false
			const slideOrigin: JumpOrigin = this.bk ? 'back' : 'slide'
			const from: JumpOrigin = this.s === 'slide' ? slideOrigin : ''
			this.go('free')
			const k = jump(this, input.mx, input.mz, from)
			this.ground = false
			this.late = 0
			if (k !== 'back' && ctx.stick > 0.2) this.yaw = Math.atan2(this.vx, this.vz)
			this.say('jump', Option.some(k))
			return true
		}
		if (wallJump(this)) {
			this.say('jump', Option.some('wall'))
			return true
		}
		return false
	}

	private actDodge(input: MoveInputOptions, ctx: {readonly grounded: boolean; readonly stick: number}) {
		if (ctx.grounded) {
			if (this.s === 'slide') return false
			const sp = hyp2(this.vx, this.vz)
			this.bk = ctx.stick <= 0.2 && sp < 3
			const forwardDir = ctx.stick > 0.2 ? Math.atan2(input.mx, input.mz) : this.yaw
			this.dir = this.bk ? this.yaw + Math.PI : forwardDir
			this.v0 = Number.clamp(Number.increment(sp), {maximum: MOVE.top, minimum: MOVE.slide.v})
			this.go('slide')
			if (!this.bk) this.yaw = this.dir
			this.say('slide')
			return true
		}
		if (this.s !== 'free' || !dive(this, input.mx, input.mz)) return false
		this.say('dive')
		return true
	}

	private act(a: MoveAction, input: MoveInputOptions) {
		const grounded = this.ground || this.late > 0
		const stick = hyp2(input.mx, input.mz)
		if (a === 'jump') return this.actJump(input, {grounded, stick})
		if (a === 'dodge') return this.actDodge(input, {grounded, stick})
		if (a === 'heavy') {
			if (grounded || this.s === 'pound') return false
			this.go('pound')
			this.mv.trick = 'pound'
			return true
		}
		if (!throwBlade(this)) return false
		this.say('throw')
		return true
	}
}
