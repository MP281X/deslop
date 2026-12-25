// How a person moves, without a picture. The fight and future places share this one file.
// On the ground vx, vz are the speed along the surface, what the legs do; hx, hz say how the ground rises. In the air they are the true speed.
import {Number, Option, Schema, Tuple} from 'effect'

import {clamp, fx, fz, hyp2, hyp3, wrap} from './math.ts'

export const MOVE = {
	back: {v: 4.2, vy: 12.6},
	belly: 0.45,
	dive: {more: 2, v: 11.5, vy: 2.6},
	down: 27,
	high: {late: 0.3, vy: 13.6},
	jump: [8.4, 9.9, 12.4] as const,
	long: {g: 0.78, v: 13, vy: 6.9},
	need: [0, 4, 5.5] as const,
	run: 7.2,
	timed: 0.17,
	top: 17,
	up: 21,
	walk: 5.6,
	wall: {late: 0.16, slow: 4.2, v: 7, vy: 9}
} as const

// g pulls you down a slope, over `steep` (tan of 50 degrees) nobody runs, `down` is what running downhill gains.
export const HILL = {down: 0.45, g: 26, steep: 1.19, top: 22} as const

export type WallTouch = {readonly id: string | number; readonly nx: number; readonly nz: number}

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
	readonly hx: number
	readonly hz: number
	readonly mv: MoveState
	vx: number
	vy: number
	vz: number
	x: number
	y: number
	yaw: number
	z: number
}

export type JumpOrigin = typeof JumpOrigin.Type
const JumpOrigin = Schema.Literals(['', 'back', 'slide'])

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

// Over the top speed you lose it quickly, not at once: a hill may lend you more.
function tooFast(s: number, options: {readonly ground: boolean}) {
	return Number.max(0, s - (options.ground ? HILL.top : MOVE.top)) * 4
}

export function fresh(): MoveState {
	return {land: 9, n: 0, pound: 0, slick: 0, trick: '', used: false, wall: Option.none(), wallT: 9}
}

// How much the ground rises for each metre of map in a direction.
export function rise(body: MoveBody, x: number = body.vx, z: number = body.vz) {
	const l = hyp2(x, z)
	return l > 1e-4 ? (body.hx * x + body.hz * z) / l : 0
}

// What a metre of ground is on the map.
export function lay(slope: number) {
	return 1 / Math.sqrt(1 + slope * slope)
}

// Too steep to run: what speed you have carries you up and dies, then you slide back.
function slideBack(body: MoveBody, mx: number, mz: number, dt: number) {
	const h = hyp2(body.hx, body.hz)
	const back = HILL.g * h * lay(h) * dt
	const side = ((mx * -body.hz + mz * body.hx) / h) * 9 * dt
	const vx = body.vx - (body.hx / h) * back - (body.hz / h) * side
	const vz = body.vz - (body.hz / h) * back + (body.hx / h) * side
	const v = hyp2(vx, vz)
	const k = v > 0 ? (Number.min(HILL.top, v) * Math.exp(-0.5 * dt)) / v : 0
	setVelocity(body, vx * k, vz * k)
}

function slopeTop(up: number) {
	return up > 0 ? 1 / (1 + up * up) : 1 - HILL.down * up * lay(up)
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

// Faster than a run: the stick only bends the way and lets the speed go slowly.
function bend(
	body: MoveBody,
	stick: readonly [number, number],
	dt: number,
	flags: {readonly ground: boolean; readonly slick: boolean}
) {
	const s = hyp2(body.vx, body.vz)
	const way = Math.atan2(body.vx, body.vz)
	const hasStick = hyp2(stick[0], stick[1]) > 0.2
	const angle = hasStick ? wrap(Math.atan2(stick[0], stick[1]) - way) : 0
	const against = hasStick && Math.abs(angle) > 2
	const turn = steerTurnRate(flags) * dt
	const loss = steerDrag({...flags, against, hasStick}) + tooFast(s, flags)
	head(body, way + (against ? 0 : clamp(angle, -turn, turn)), Number.max(0, s - loss * dt))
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
	const tilt = ground ? hyp2(body.hx, body.hz) : 0
	if (tilt > HILL.steep) {
		slideBack(body, mx, mz, dt)
		return
	}
	const top = (run ? MOVE.run : MOVE.walk) * (ground ? slopeTop(rise(body, mx, mz)) : 1)
	const slick = ground && body.mv.slick > 0
	if (slick && tilt > 0.1) {
		const pullDown = HILL.g * lay(tilt) * dt
		setVelocity(body, body.vx - body.hx * pullDown, body.vz - body.hz * pullDown)
	}
	if (hyp2(body.vx, body.vz) > top + 0.05 || slick) {
		bend(body, Tuple.make(mx, mz), dt, {ground, slick})
		return
	}
	const k = 1 - Math.exp(-(ground ? 16 : 4.5) * dt)
	setVelocity(body, body.vx + (mx * top - body.vx) * k, body.vz + (mz * top - body.vz) * k)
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
