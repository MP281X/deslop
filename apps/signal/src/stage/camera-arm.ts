// The way from the chest to the lens among walls: lifted over what is near, slid around a corner, shortened as the last resort.
import {Array, Number, Option, pipe} from 'effect'

import type {Shot} from './camera-shot.ts'
import type {Sight} from './sight.ts'

import type {Body} from '#rules/body.ts'
import {clamp, damp, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Lifts tried over whatever is in the way, then turns around it, both in radians.
const LIFTS = [0.45, 0.78, 1.06]
const TURNS = [0.559, 1.06, 1.549, 2.1, 2.69]
const LEVEL_TURNS = [0, 0.82, -0.82, 1.51, -1.51, 2.43, -2.43, 3.14]
// Nearer than this the lens stands between a cloak and a wall.
const NEAREST = 2.24
const HOLDS = NEAREST + 0.46

type Try = {readonly free: number; readonly lift: number; readonly turn: number; readonly way: Vec3}

export class Arm {
	// The share of its length that is free.
	share = 1
	// Radians it is lifted and turned out of the way, and how far the last floor pushed it up.
	lift = 0
	raised = 0
	private hasEye = false
	private readonly sight: Sight
	private turn = 0

	constructor(sight: Sight) {
		this.sight = sight
	}

	reset() {
		this.share = 1
		this.lift = 0
		this.raised = 0
		this.turn = 0
		this.hasEye = false
	}

	// Never into the floor.
	stayUp(shot: Shot, lowest: number, dt: number) {
		this.raised = pipe(lowest - (shot.dy + shot.y), Number.max(0), Number.max(damp(this.raised, 0, 11, dt)))
		shot.rise(this.raised)
	}

	// How much of the way to the lens is free, seen from the brow, the feet and both sides of the chest.
	private reach(shot: Shot, way: Vec3) {
		const end = shot.around(way[0], way[1], way[2])
		const chest = this.sight.test(shot.around(0, -0.31, 0), end)
		if (chest < 0.05) return chest
		const wide = 0.359 / Number.max(0.01, Math.hypot(way[0], way[2]))
		const u = way[2] * wide
		const v = -way[0] * wide
		const middle = shot.around(0, 0, 0)
		return pipe(
			chest,
			Number.min(this.sight.test(middle, [end[0] + u * 0.52, end[1] - 0.109, end[2] + v * 0.52])),
			Number.min(this.sight.test(middle, [end[0] - u * 0.52, end[1] - 0.109, end[2] - v * 0.52])),
			Number.min(this.sight.test(middle, [end[0], end[1] + 0.128, end[2]])),
			Number.min(this.sight.test(shot.around(0, 0.767, 0), end)),
			Number.min(this.sight.test(shot.around(0, -0.273, 0), end)),
			Number.min(this.sight.test(shot.around(0, -0.65, 0), end)),
			Number.min(this.sight.test(shot.around(u, 0.22, v), end)),
			Number.min(this.sight.test(shot.around(-u, 0.22, -v), end))
		)
	}

	// A step of a dodge can travel a quarter of a metre between two pictures, so the corner ahead counts already.
	private reachAhead(shot: Shot, free: number, long: number) {
		const body: Body = shot.view.body
		if (body.act.kind !== 'dodge' || body.pace <= 5.5 || free * long <= HOLDS) return free
		const early = Number.min(0.119, 1.59 / Number.max(body.pace, 1))
		const x = body.dx * early
		const z = body.dz * early
		const ahead = this.sight.test(shot.around(x, -0.28, z), shot.around(x + shot.dx, shot.dy, z + shot.dz))
		return ahead < 0.78 && ahead > 0.025 ? Number.min(free, ahead) : free
	}

	fit(shot: Shot, dt: number) {
		const long = Math.hypot(shot.dx, shot.dy, shot.dz)
		const free = this.reachAhead(shot, this.reach(shot, shot.way), long)
		const clear =
			free * long < HOLDS + 0.196 || this.lift > 0.0001 || Math.abs(this.turn) > 0.0001
				? this.goAround(shot, {free, long}, dt)
				: free
		const size = Math.hypot(shot.dx, shot.dy, shot.dz)
		const share = pipe(
			damp(this.share, 1, 7.2, dt),
			Number.max(NEAREST / size),
			Number.min(clear < 1 ? Number.max(0.035, clear - 0.182 / size) : clear)
		)
		this.share = share > 0.996 ? 1 : share
	}

	// Lifts above the obstacle first, then slides along it. The side of the last picture is kept when two are equal.
	private goAround(shot: Shot, now: {readonly free: number; readonly long: number}, dt: number) {
		const [dx, , dz] = shot.way
		const flat = Math.hypot(dx, dz)
		const target = Number.clamp(now.long, {maximum: 3.54, minimum: HOLDS})
		const best = {score: Number.min(now.free * now.long, HOLDS), way: Option.none<Try>()}
		const holds = (turn: number, lift: number) => {
			const by = (target * Math.cos(lift)) / Number.max(0.01, flat)
			const cos = Math.cos(turn)
			const sin = Math.sin(turn)
			const way: Vec3 = [(dx * cos + dz * sin) * by, Math.sin(lift) * target, (dz * cos - dx * sin) * by]
			const free = this.reach(shot, way)
			const score =
				Number.min(HOLDS, free * target) -
				0.123 * Math.abs(turn - this.turn) -
				0.138 * Math.abs(lift - this.lift) -
				0.094 * Math.abs(turn)
			if (score > best.score) {
				best.score = score
				best.way = Option.some({free, lift, turn, way})
			}
			return free * target >= HOLDS + 0.11
		}
		if (best.score < HOLDS && (this.lift === 0 || !holds(this.turn, this.lift))) {
			const side = this.turn < 0 ? -1 : 1
			if (!(
				Array.some(LIFTS, lift => holds(0, lift)) ||
				Array.some(TURNS, turn => holds(side * turn, 0.57) || holds(-side * turn, 0.57)) ||
				Array.some(LEVEL_TURNS, turn => holds(turn, 0.039))
			)) {
				holds(0, 1.41)
			}
		}
		return Option.match(best.way, {
			onNone: () => (this.lift === 0 && this.turn === 0 ? now.free : this.comeBack(shot, now, dt)),
			onSome: found => {
				this.lift = found.lift
				this.turn = found.turn
				shot.aimAlong(found.way)
				return found.free
			}
		})
	}

	// Back to the wished side, as long as that leaves room.
	private comeBack(shot: Shot, now: {readonly free: number; readonly long: number}, dt: number) {
		const [dx, dy, dz] = shot.way
		const flat = Math.hypot(dx, dz)
		const lift = damp(this.lift, 0, 9, dt)
		this.lift = lift < 0.003 ? 0 : lift
		this.turn = lift < 0.003 ? 0 : damp(this.turn, 0, 9, dt)
		const height = Number.max(Math.atan2(dy, flat), this.lift)
		const by = (now.long * Math.cos(height)) / flat
		const cos = Math.cos(this.turn)
		const sin = Math.sin(this.turn)
		const way: Vec3 = [(dx * cos + dz * sin) * by, now.long * Math.sin(height), (dz * cos - dx * sin) * by]
		const free = this.reach(shot, way)
		if (free * now.long < NEAREST) return now.free
		shot.aimAlong(way)
		return free
	}

	// The lens walks around a corner from where it stood, never straight through the brick.
	walk(shot: Shot, eye: Vec3, now: {readonly dt: number; readonly isManual: boolean}) {
		const hadEye = this.hasEye
		this.hasEye = true
		if (!hadEye || now.dt <= 0 || shot.view.body.isJumped) return
		const old: Vec3 = [eye[0] - shot.x, eye[1] - shot.y, eye[2] - shot.z]
		const wish: Vec3 = [shot.dx * this.share, shot.dy * this.share, shot.dz * this.share]
		const delta = Math.hypot(wish[0] - old[0], wish[1] - old[1], wish[2] - old[2])
		const allowed = now.dt * (now.isManual ? 21.2 : 17.1)
		if (delta <= allowed) return
		const part = allowed / delta
		const next: Vec3 = [
			old[0] + (wish[0] - old[0]) * part,
			old[1] + (wish[1] - old[1]) * part,
			old[2] + (wish[2] - old[2]) * part
		]
		const best = {cost: delta, way: Option.none<Vec3>()}
		const reaches = (to: Vec3, slack = 0.13) =>
			Option.exists(this.shortened(shot, to), way => {
				const step = Math.hypot(way[0] - old[0], way[1] - old[1], way[2] - old[2])
				const cost = step + slack * Math.hypot(way[0] - wish[0], way[1] - wish[1], way[2] - wish[2])
				if (cost < best.cost) {
					best.cost = cost
					best.way = Option.some(way)
				}
				return step <= allowed * 1.065
			})
		// A corner can cut the line from somebody who moves although the eye itself stood still:
		// along it or a little higher then, not to the opposite side.
		const by = (0.68 * allowed) / Number.max(0.01, Math.hypot(old[0], old[2]))
		if (!(
			reaches(next) ||
			reaches([next[0], next[1] + allowed * 0.62, next[2]]) ||
			reaches([old[0], old[1] + 0.66 * allowed, old[2]]) ||
			reaches([next[0] + by * old[2], next[1], next[2] - by * old[0]]) ||
			reaches([next[0] - by * old[2], next[1], next[2] + by * old[0]])
		)) {
			reaches([next[0], next[1] - allowed * 0.52, next[2]])
			reaches([old[0] * (1 - by), old[1] - 0.26 * allowed, old[2] * (1 - by)])
			reaches(old, 0.22)
		}
		Option.map(best.way, way => {
			shot.turnBy(wrap(Math.atan2(way[0], way[2]) - Math.atan2(wish[0], wish[2])))
			shot.aimAlong([way[0] / this.share, way[1] / this.share, way[2] / this.share])
		})
	}

	// As much of a way as is free, where that still leaves room for a body.
	private shortened(shot: Shot, way: Vec3) {
		const long = Math.hypot(way[0], way[1], way[2])
		if (long < 1.32 || way[1] + shot.y < shot.base + 0.287) return Option.none<Vec3>()
		const full = this.reach(shot, way)
		const free = full < 0.626 ? this.throughGap(shot, way) : full
		const share = free >= 1 ? 1 : clamp(free - 0.163 / long)
		if (long * share < (shot.view.body.air > 0 ? 2.06 : 1.55)) return Option.none<Vec3>()
		return Option.some<Vec3>([way[0] * share, way[1] * share, way[2] * share])
	}

	// Only what the lens itself needs, when just a shoulder met a corner.
	private throughGap(shot: Shot, way: Vec3) {
		const end = shot.around(way[0], way[1], way[2])
		const middle = shot.around(0, 0, 0)
		const u = Math.cos(shot.boom) * 0.11
		const v = Math.sin(shot.boom) * 0.11
		return pipe(
			this.sight.test(shot.around(0, -0.31, 0), end),
			Number.min(this.sight.test(shot.around(0, 0.661, 0), end)),
			Number.min(this.sight.test(middle, [end[0] + u, end[1] - 0.084, end[2] - v])),
			Number.min(this.sight.test(middle, [end[0] - u, end[1] - 0.084, end[2] + v]))
		)
	}
}
