// A knight on the wire: what their machine sends of a body, and the body a friend's machine makes of it again.
import {Number, Option, Struct} from 'effect'

import {Mark} from './contract.ts'

import type {Act, Body, Passage} from '#rules/body.ts'
import {STEP_UP} from '#rules/ground.ts'
import type {Ground} from '#rules/ground.ts'
import {clamp, lerp, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Trace} from '#rules/timeline.ts'
import {DT} from '#rules/timings.ts'

export function markOf(body: Body, tick: number, passage: Option.Option<Passage>) {
	const act: Act = body.act
	return Mark.make({
		act: {
			age: Number.round(act.since, 3),
			...Struct.pick(act, ['isBlocked', 'isFast', 'isHeld', 'isHolding', 'kind', 'phase', 'swing']),
			recover: Number.round(act.recover, 3),
			total: Number.round(act.total, 3),
			window: Number.round(act.window, 3),
			x: Number.round(act.x, 3),
			z: Number.round(act.z, 3)
		},
		aim: Number.round(body.aim, 3),
		air: Number.round(body.air, 3),
		at: [Number.round(body.x, 3), Number.round(body.y, 3), Number.round(body.z, 3)],
		beyond: Number.round(body.beyond, 3),
		clock: Number.round(body.clock, 3),
		hp: body.hp,
		isFighting: body.isFighting,
		isJumped: body.isJumped,
		pace: Number.round(body.pace, 3),
		parries: body.parries,
		passage,
		stop: Number.round(body.stop, 3),
		tick,
		tilt: Number.round(body.tilt, 3),
		way: [Number.round(body.dx, 3), Number.round(body.dy, 3), Number.round(body.dz, 3)],
		yaw: Number.round(body.yaw, 3)
	})
}

// Where the enemy finds them. Every machine reads it from the same mark, so all of them work out the same.
export function traceOf(id: number, mark: Mark) {
	return {
		id,
		isEngaged: mark.isFighting,
		isStanding: mark.act.kind !== 'ko' && mark.act.kind !== 'rise',
		isWhiffing: mark.isFighting && mark.act.phase === 'whiff',
		tick: mark.tick,
		x: mark.at[0],
		z: mark.at[2]
	} satisfies Trace
}

function mixed(from: Vec3, to: Vec3, share: number) {
	return [lerp(from[0], to[0], share), lerp(from[1], to[1], share), lerp(from[2], to[2], share)] satisfies Vec3
}

function turned(from: number, to: number, share: number) {
	return from + wrap(to - from) * share
}

// The act of the later mark once it had begun, else the earlier one going on.
function actAt(from: Mark, to: Mark, tick: number) {
	const before = (to.tick - tick) * DT
	const isSame = from.act.kind === to.act.kind && from.act.swing === to.act.swing && from.act.age <= to.act.age
	const isBegun = !isSame && to.act.age >= before
	const act = isBegun || from.tick === to.tick ? to.act : from.act
	const passed = isBegun ? -before : (tick - from.tick) * DT
	const share = clamp((tick - from.tick) / Number.max(1, to.tick - from.tick))
	const since = isSame ? lerp(from.act.age, to.act.age, share) : act.age + passed
	return {
		...Struct.omit(act, ['age']),
		left: Number.max(0, act.total - since),
		since: Number.max(0, since)
	} satisfies Act
}

// The body between two marks. What the ground there is like everybody can look up themselves.
export function bodyAt(from: Mark, to: Mark, tick: number, ground: Ground) {
	const share = clamp((tick - from.tick) / Number.max(1, to.tick - from.tick))
	const at =
		(to.isJumped || from.isFighting !== to.isFighting) && Math.hypot(to.at[0] - from.at[0], to.at[2] - from.at[2]) > 2
			? to.at
			: mixed(from.at, to.at, share)
	const way = mixed(from.way, to.way, share)
	const newest = share < 1 ? from : to
	const floor = ground.under(at[0], at[1] + STEP_UP, at[2], 0.103)
	const isFlying = newest.air > 0 || newest.beyond > 0
	return {
		act: actAt(from, to, tick),
		aim: turned(from.aim, to.aim, share),
		air: newest.air,
		airHeight: newest.air > 0 ? clamp(at[1] - floor.level, 0, 4) : 0,
		beyond: newest.beyond,
		clock: lerp(from.clock, to.clock, share),
		deck: isFlying ? Option.none() : floor.kind,
		dx: way[0],
		dy: way[1],
		dz: way[2],
		floor: isFlying ? floor.level : at[1],
		hp: newest.hp,
		isFighting: newest.isFighting,
		isJumped: newest.isJumped,
		pace: lerp(from.pace, to.pace, share),
		parries: newest.parries,
		passage: Option.none(),
		stop: newest.stop,
		tilt: lerp(from.tilt, to.tilt, share),
		x: at[0],
		y: at[1],
		yaw: turned(from.yaw, to.yaw, share),
		z: at[2]
	} satisfies Body
}
