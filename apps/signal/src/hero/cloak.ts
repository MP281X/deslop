// The knight's cloak: heavy cloth from shoulder to shoulder, down to the ankles. Every knot has its weight, the threads hold them together, the air pushes on them and the body is in the way.
import {Array, Number, Predicate, Schema} from 'effect'

import {Limbs} from './cloak-limbs.ts'
import file from './cloak.json' with {type: 'json'}
import {add, dot, pointIn, scale, sub} from './frames.ts'
import type {Frame, Pose} from './pose.ts'
import {SEGMENTS, spotsOf, threadsOf} from './threads.ts'
import {COLUMNS, Knot, ROWS, STEP} from './weave.ts'
import type {Limb, Spot, Thread} from './weave.ts'

import {between, clamp, forRange, lerp, soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Sight} from '#stage/sight.ts'

// Where it hangs from the root of the neck: half its width, and how far back and up, in the middle and at the tips.
const PINS = {back: -0.09, fall: 0.05, half: 0.33, high: -0.07, tips: 0.055}
// Metres a second it gains in every second of falling.
const WEIGHT = 13
// How much of the body's own start and stop it takes along, and how much when they are sudden.
const OWN = 0.45
const SUDDEN = {from: 8, share: 0.9, to: 25}
// The push of the air with speed squared, and how much of it lifts; each tail a little different, and apart in the air of a blow.
const AIR = {fans: [0.02, 0.2, -0.02, -0.22], lift: 0.28, push: 0.69, tails: [0.05, -0.04, 0.03, -0.06]}
// Half the width of the hem standing and running, how far it trails behind a standing body, and how strongly it returns to that.
const CUT = {behind: 0.55, returns: 14, runs: 0.43, stands: 0.56}
// How hard its edges are drawn forward round somebody who stands.
const WRAP = 0.35
// Waves that run down it: strength, turns a second, the slow breath at rest and the light wind from ahead.
const WAVES = {breeze: 0.1, still: 0.22, strength: 0.255, turns: 2.1}
// How fast swinging dies in the weave and in the air.
const DAMP = {air: 0.45, weave: 4.5}
// How far to the left it flies at a run, past the blade.
const ASIDE = 0.69
// How much of a quick about turn it goes along with, and between which speeds of turning.
const CARRY = {from: 2.5, share: 0.8, to: 7}
// The air of a blow: metres a second for each unit of power, how long it lasts and how fast it dies.
const BLAST = {dies: 5, lasts: 0.22, speed: 5}
// How far it can fly up from hanging, in degrees.
const LIDS = {blast: 75, dash: 69, fall: 158, run: 87, still: 60}
// How much of what flies higher is pressed down in a step, metres at most, and the part of it that is not speed.
const PRESS = {most: 0.05, share: 0.5, spared: 0.6}
// Air faster than this pushes no harder, and how much of the air from below it feels in a small jump.
const GALE = {below: 0.15, most: 6}
// How strongly each fold keeps its place across the back, slow and fast.
const HUG = {fast: 37, slow: 16}
const ROUNDS = [0, 1, 2]

// The cloak already hung, so somebody can appear anywhere without waiting for it: each knot from the shoulder above it, to the left, up and ahead, in centimetres.
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the cloth needs it before anything runs.
const HUNG = Schema.decodeUnknownSync(
	Schema.Record(
		Schema.Literals(['flown', 'still']),
		Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]))
	)
)(file)

export type CloakStep = {
	readonly dt: number
	readonly ground: (x: number, z: number) => number
	readonly isFirst: boolean
	readonly pose: Pose
}

// Many times faster than `Math.hypot`, and it is asked for every knot.
function sizeOf(x: number, y: number, z: number) {
	const square = x * x + y * y + z * z
	return Math.sqrt(square)
}

function shouldersOf(chest: Frame) {
	return Array.makeBy(COLUMNS, column => {
		const side = Number.decrement((2 * column) / Number.decrement(COLUMNS))
		const square = side * side
		return pointIn(chest, [side * PINS.half, PINS.high - PINS.fall * square, PINS.back + PINS.tips * square])
	})
}

type Back = {readonly cos: number; readonly sin: number; readonly x: number; readonly z: number}

// The columns beside a knot. Below the tears the cloth hangs in tails two columns wide.
function rightOf(knot: Knot) {
	if (knot.row <= 3) return Number.max(0, Number.decrement(knot.column))
	return knot.column % 2 === 1 ? Number.decrement(knot.column) : knot.column
}

function leftOf(knot: Knot) {
	if (knot.row <= 3) return Number.min(Number.decrement(COLUMNS), Number.increment(knot.column))
	return knot.column % 2 === 1 ? knot.column : Number.increment(knot.column)
}

function liftOf(tail: number, out: number) {
	return (AIR.tails[tail] ?? 0) + (AIR.fans[tail] ?? 0) * out
}

export class Cloak {
	// Where every knot is, as the graphics chip reads them.
	readonly points = new Float32Array(3 * COLUMNS * ROWS)
	roll = 0
	ripple = 0.006

	private accumulated = 0
	private ax = 0
	private az = 0
	private back = 0
	private blast = {x: 0, z: 0}
	private blew = 9
	private clock = 7.3
	private drop = 0
	private duel = 0
	private flat = 0
	private held = 0
	private readonly hem: readonly Knot[]
	private hooks: readonly Vec3[] = []
	private isReady = false
	private readonly knots: readonly Knot[]
	private limbs: readonly Limb[] = []
	private readonly around = new Limbs()
	private middle: Vec3 = [0, 0, 0]
	private raw = 0
	private readonly rows: readonly (readonly Knot[])[]
	private spin = 0
	private readonly spots: readonly (readonly Spot[])[]
	private tall = 1
	private readonly threads: readonly Thread[]
	private readonly tried = new Float64Array(3 * COLUMNS * ROWS)
	private up = 0
	private velocity: Vec3 = [0, 0, 0]
	private was: readonly Vec3[] = []
	private wind: Vec3 = [0, 0, 0]
	private yaw = 0

	constructor() {
		this.knots = Array.makeBy(COLUMNS * ROWS, index => new Knot(Math.floor(index / COLUMNS), index % COLUMNS))
		this.rows = Array.chunksOf(this.knots, COLUMNS)
		this.hem = Array.drop(this.knots, COLUMNS)
		this.threads = threadsOf(this.knots)
		this.spots = Array.makeBy(Number.decrement(ROWS), index => spotsOf(this.knots, Number.increment(index)))
	}

	// 1 while it hangs from somebody who stands; 0 while they move, fall or kneel, or a blow has just blown it about.
	get calm() {
		return (
			(1 - soft(Math.hypot(this.velocity[0], this.velocity[2]), 0.3, 2.2)) *
			(1 - soft(Math.abs(this.velocity[1]), 0.5, 2)) *
			soft(this.blew, 0.6, 1.4) *
			this.tall
		)
	}

	// For a moment the air rushes away from there.
	gust(from: Vec3, power: number) {
		const x = this.middle[0] - from[0]
		const z = this.middle[2] - from[2]
		const far = Math.hypot(x, z)
		const by = (power * BLAST.speed) / (far === 0 ? 1 : far)
		this.blast = {x: x * by, z: z * by}
		this.blew = 0
	}

	// Which way the sheet faces at every knot.
	private face() {
		for (const knot of this.hem) {
			const row = this.rows[knot.row] ?? []
			const right = row[rightOf(knot)] ?? knot
			const left = row[leftOf(knot)] ?? knot
			const above = this.rows[Number.decrement(knot.row)]?.[knot.column] ?? knot
			const below = this.rows[Number.increment(knot.row)]?.[knot.column] ?? knot
			const ax = left.x - right.x
			const ay = left.y - right.y
			const az = left.z - right.z
			const bx = below.x - above.x
			const by = below.y - above.y
			const bz = below.z - above.z
			const nx = ay * bz - az * by
			const ny = az * bx - ax * bz
			const nz = ax * by - ay * bx
			const size = sizeOf(nx, ny, nz)
			const inverse = 1 / (size === 0 ? 1 : size)
			knot.nx = nx * inverse
			knot.ny = ny * inverse
			knot.nz = nz * inverse
		}
	}

	// The way the back is turned, and its middle between the shoulders.
	private get spine() {
		const right = this.hooks[3] ?? this.middle
		const left = this.hooks[4] ?? this.middle
		return {cos: Math.cos(this.yaw), sin: Math.sin(this.yaw), x: (right[0] + left[0]) / 2, z: (right[2] + left[2]) / 2}
	}

	// The speeds the air, the cut and the weight give every knot in a step.
	private blow(runs: number, out: number) {
		const back: Back = this.spine
		const below = lerp(GALE.below, 1, Number.min(1, this.drop))
		const gale = lerp(GALE.most, 1.2, this.back)
		const lively = Number.max(runs, this.up)
		const hug = lerp(HUG.slow, HUG.fast, lively)
		const inWeave = 1 - Math.exp(-STEP * DAMP.weave)
		const inAir = Math.exp(-STEP * DAMP.air)
		for (const knot of this.hem) {
			const down: number = knot.down
			const side: number = knot.side
			const tail: number = knot.tail
			// The air as the cloth feels it.
			const windX = this.wind[0] - knot.vx
			const windY = this.wind[1] - knot.vy + this.velocity[1] * (1 - below)
			const windZ = this.wind[2] - knot.vz
			const flat = Math.hypot(windX, windZ)
			const damped = flat > gale ? gale / flat : 1
			const wx = windX * damped
			const wz = windZ * damped
			const wind = sizeOf(wx, windY, wz)
			const level = Math.hypot(wx, wz)
			const facing = wx * knot.nx + windY * knot.ny + wz * knot.nz
			const wave =
				Math.sin(this.roll - 2 * Math.PI * 1.15 * down - tail * 1.7 - side * 0.6) *
				WAVES.strength *
				runs *
				Math.sqrt(down) *
				wind *
				wind *
				AIR.push
			const breath =
				WAVES.still *
				(1 - runs) *
				down *
				(Math.sin(this.clock * 1.15 - 2.2 * down + side * 1.3) + 0.5 * Math.sin(this.clock * 2.3 + knot.column))
			const hook = this.hooks[knot.column] ?? this.middle
			const lift =
				(AIR.lift + liftOf(tail, out) * down) * AIR.push * level * level * (1 - soft(knot.y - hook[1], -0.35, 0.12))
			const px = knot.x - back.x
			const pz = knot.z - back.z
			const aside =
				(side * lerp(PINS.half, lerp(CUT.stands, CUT.runs, runs), down) +
					ASIDE * runs * down -
					(px * back.cos + pz * -back.sin)) *
				hug
			const breeze =
				1 +
				WAVES.breeze *
					(Math.sin(this.clock * 0.9 - 1.1 * down + tail * 0.8) + 0.4 * Math.sin(this.clock * 2.1 + tail * 2.1))
			const behind =
				(-0.12 -
					lerp(0.3, CUT.behind, this.tall) * down * down * breeze +
					WRAP * this.tall * side * side * soft(down, 0.05, 0.5) -
					(px * back.sin + pz * back.cos)) *
				CUT.returns *
				(1 - runs)
			const press = 0.45 * Math.abs(facing) * facing
			const ripple = wave + breath
			const ax =
				AIR.push * (0.55 * wind * wx + press * knot.nx * 1.6) + knot.nx * ripple + back.cos * aside + back.sin * behind
			const ay =
				AIR.push * (0.55 * wind * windY + press * knot.ny * 1.6) +
				knot.ny * ripple +
				Number.min(lift, WEIGHT * 0.92) -
				WEIGHT
			const az =
				AIR.push * (0.55 * wind * wz + press * knot.nz * 1.6) + knot.nz * ripple + -back.sin * aside + back.cos * behind
			const force = sizeOf(ax, ay, az)
			const step = (force > 90 ? 90 / force : 1) * STEP
			// Swinging dies in the weave: every knot is drawn to the speed of the one it hangs from.
			const above = this.rows[Number.decrement(knot.row)]?.[knot.column] ?? knot
			const isTop = knot.row === 1
			const vx = isTop ? this.velocity[0] : above.vx
			const vy = isTop ? this.velocity[1] : above.vy
			const vz = isTop ? this.velocity[2] : above.vz
			knot.vx = (knot.vx + (vx - knot.vx) * inWeave) * inAir + ax * step
			knot.vy = (knot.vy + (vy - knot.vy) * inWeave) * inAir + ay * step
			knot.vz = (knot.vz + (vz - knot.vz) * inWeave) * inAir + az * step
		}
	}

	// A quick turn takes it round.
	private carry() {
		if (this.spin === 0) return
		const cos = Math.cos(this.spin * STEP)
		const sin = Math.sin(this.spin * STEP)
		for (const knot of this.hem) {
			const px = knot.x - this.middle[0]
			const pz = knot.z - this.middle[2]
			const vx = knot.vx - this.velocity[0]
			const vz = knot.vz - this.velocity[2]
			knot.x = this.middle[0] + px * cos + pz * sin
			knot.z = this.middle[2] + pz * cos - px * sin
			knot.vx = this.velocity[0] + vx * cos + vz * sin
			knot.vz = this.velocity[2] + vz * cos - vx * sin
		}
	}

	// In a sudden start, stop or turn it goes with the body, or it would fold over the head.
	private move() {
		const jolt = SUDDEN.share * soft(Math.hypot(this.ax, this.az), SUDDEN.from, SUDDEN.to)
		const own = lerp(OWN, 1, Number.max(this.held, jolt))
		const x = this.ax * own * STEP
		const z = this.az * own * STEP
		for (const knot of this.hem) {
			knot.ox = knot.x
			knot.oy = knot.y
			knot.oz = knot.z
			knot.vx += x
			knot.vz += z
			knot.x += knot.vx * STEP
			knot.y += knot.vy * STEP
			knot.z += knot.vz * STEP
		}
	}

	// What flies too high is turned down about the shoulder it hangs from, not pressed flat.
	private cover(runs: number, out: number, speed: number) {
		const lively = lerp(LIDS.still, LIDS.run, Number.max(runs, this.up))
		const dashing = lerp(lively, LIDS.dash, Number.max(soft(speed, 7.5, 11), this.up))
		const lid = (lerp(lerp(dashing, LIDS.blast, out), LIDS.fall, this.drop) * Math.PI) / 180
		const most = -Math.cos(lid)
		for (const knot of this.hem) {
			const hook = this.hooks[knot.column] ?? this.middle
			const dx = knot.x - hook[0]
			const dy = knot.y - hook[1]
			const dz = knot.z - hook[2]
			const far = Number.max(0.000001, sizeOf(dx, dy, dz))
			const over = dy / far - most - this.flat
			if (over > 0) {
				const flat = Number.max(0.000001, Math.hypot(dx, dz))
				const share = Number.min(PRESS.share, PRESS.most / (far * over))
				const down = far * (dy / far - over * share)
				const wide = Math.sqrt(Number.max(0.000001, far * far - down * down)) / flat
				const to = [hook[0] + dx * wide, hook[1] + down, hook[2] + dz * wide] satisfies Vec3
				knot.ox += (to[0] - knot.x) * PRESS.spared
				knot.oy += (to[1] - knot.y) * PRESS.spared
				knot.oz += (to[2] - knot.z) * PRESS.spared
				knot.put(to)
			}
		}
	}

	// No knot is ever further from its shoulder than there is cloth.
	private hang() {
		for (const knot of this.hem) {
			const hook = this.hooks[knot.column] ?? this.middle
			const most = (SEGMENTS[knot.column] ?? 0) * knot.row * 1.01
			const dx = knot.x - hook[0]
			const dy = knot.y - hook[1]
			const dz = knot.z - hook[2]
			const square = dx * dx + dy * dy + dz * dz
			if (square > most * most) {
				const by = most / Math.sqrt(square)
				knot.put([hook[0] + dx * by, hook[1] + dy * by, hook[2] + dz * by])
			}
		}
	}

	// Many limbs push one knot: together no more than one of them alone may, or it is thrown about.
	private keepOff(most: number) {
		const tried = this.tried
		forRange(0, this.knots.length, index => {
			const knot = this.knots[index]
			if (Predicate.isUndefined(knot)) return
			tried[3 * index] = knot.x
			tried[Number.increment(3 * index)] = knot.y
			tried[3 * index + 2] = knot.z
		})
		for (const limb of this.limbs) limb.press(this.spots, most)
		forRange(COLUMNS, this.knots.length, index => {
			const knot = this.knots[index]
			if (Predicate.isUndefined(knot)) return
			const way = [
				knot.x - (tried[3 * index] ?? 0),
				knot.y - (tried[Number.increment(3 * index)] ?? 0),
				knot.z - (tried[3 * index + 2] ?? 0)
			] satisfies Vec3
			const square = dot(way, way)
			if (square > most * most) knot.nudge(way, Number.decrement(most / Math.sqrt(square)), 1)
		})
	}

	// Even at a hard turn the hem does not blow through the knees.
	private keepBehind() {
		const back: Back = this.spine
		for (const knot of this.hem) {
			const front = (knot.x - back.x) * back.sin + (knot.z - back.z) * back.cos - (0.11 - 0.57 * knot.down)
			if (front > 0) knot.nudge([back.sin, 0, back.cos], -front, 0.84)
		}
	}

	private settle(ground: CloakStep['ground']) {
		const inverse = 1 / STEP
		for (const knot of this.hem) {
			const floor = ground(knot.x, knot.z) + 0.03
			const isLying = knot.y < floor
			if (isLying) knot.y = floor
			const grip = isLying ? Math.exp(-STEP * 9) : 1
			const vx = (knot.x - knot.ox) * inverse * grip
			const vy = (knot.y - knot.oy) * inverse
			const vz = (knot.z - knot.oz) * inverse * grip
			const square = vx * vx + vy * vy + vz * vz
			const slow = square > 484 ? 22 / Math.sqrt(square) : 1
			knot.vx = vx * slow
			knot.vy = vy * slow
			knot.vz = vz * slow
		}
	}

	private pin() {
		forRange(0, COLUMNS, column => {
			this.knots[column]?.put(this.hooks[column] ?? this.middle)
		})
	}

	private solve(ground: CloakStep['ground']) {
		this.clock += STEP
		const speed = Math.hypot(this.velocity[0] - this.wind[0], this.velocity[2] - this.wind[2])
		const runs = soft(speed, 0.8, 5.5)
		const out = 1 - soft(this.blew, 0.25, 0.6)
		this.roll += 2 * Math.PI * STEP * lerp(0.35, WAVES.turns, runs)
		this.face()
		this.blow(runs, out)
		this.carry()
		this.move()
		this.pin()
		this.cover(runs, out, speed)
		this.hang()
		for (const limb of this.limbs) limb.look(this.rows)
		for (const round of ROUNDS) {
			for (const thread of this.threads) thread.pull()
			if (round > 0) this.keepOff(0.08)
		}
		this.hang()
		this.keepBehind()
		this.settle(ground)
	}

	// Pulls it back along itself wherever a wall crosses it, from the shoulders down.
	trail(sight: Sight) {
		forRange(COLUMNS, COLUMNS * ROWS, index => {
			const from = this.drawnAt(index - COLUMNS)
			const to = this.drawnAt(index)
			const free = sight.test(from, to)
			if (free === 1) return
			const by = sub(between(from, to, Number.max(0, free - 0.115)), to)
			forRange(0, ROWS - Math.floor(index / COLUMNS), below => {
				const at = index + below * COLUMNS
				this.points.set(add(this.drawnAt(at), by), 3 * at)
			})
		})
	}

	private drawnAt(index: number) {
		return [
			this.points[3 * index] ?? 0,
			this.points[Number.increment(3 * index)] ?? 0,
			this.points[3 * index + 2] ?? 0
		] satisfies Vec3
	}

	private begin(step: CloakStep) {
		this.hooks = shouldersOf(step.pose.chest)
		this.was = this.hooks
		this.yaw = step.pose.yaw
		this.raw = step.pose.yaw
		this.spin = 0
		this.blast = {x: 0, z: 0}
		this.blew = 9
		this.velocity = [step.pose.velocity[0], 0, step.pose.velocity[2]]
		this.ax = 0
		this.az = 0
		this.middle = step.pose.chest[3]
		this.wind = [0, 0, 0]
		const cos = Math.cos(step.pose.yaw)
		const sin = Math.sin(step.pose.yaw)
		const goes = soft(Math.hypot(step.pose.velocity[0], step.pose.velocity[2]), 0.8, 5.5)
		forRange(0, this.hem.length, index => {
			const knot = this.hem[index]
			const still = HUNG.still[index]
			const flown = HUNG.flown[index]
			if (Predicate.isUndefined(knot) || Predicate.isUndefined(still) || Predicate.isUndefined(flown)) return
			const hook = this.hooks[knot.column] ?? this.middle
			const left = lerp(still[0], flown[0], goes) / 100
			const up = lerp(still[1], flown[1], goes) / 100
			const ahead = lerp(still[2], flown[2], goes) / 100
			knot.put([hook[0] + left * cos + ahead * sin, hook[1] + up, hook[2] + ahead * cos - left * sin])
			knot.vx = this.velocity[0]
			knot.vy = 0
			knot.vz = this.velocity[2]
		})
		this.pin()
		this.accumulated = 0
		this.duel = step.pose.isFighting ? 1 : 0
		this.tall = soft(step.pose.chest[1][1], 0.3, 0.85)
		this.limbs = this.around.step(step.pose, this.duel, {isFirst: true})
		this.isReady = true
		// It hangs almost still already.
		forRange(0, 12, () => {
			this.solve(step.ground)
		})
	}

	// How the shoulders move, a little after the shoulders themselves.
	private follow(step: CloakStep) {
		const at = step.pose.chest[3]
		const now = scale(sub(at, this.middle), 1 / step.dt)
		const ahead = now[0] * Math.sin(step.pose.yaw) + now[2] * Math.cos(step.pose.yaw)
		const back = step.pose.isFighting ? soft(-ahead, 2, 5) : 0
		this.back += (back - this.back) * (back > this.back ? 1 : 1 - Math.exp(-step.dt * 5))
		const jolt = soft(Math.hypot(now[0] - this.velocity[0], now[2] - this.velocity[2]), 2, 5)
		this.held = Number.max(jolt, Number.max(this.back, this.held * Math.exp(-step.dt * 6)))
		const share = 1 - Math.exp(-step.dt * (30 + 300 * this.held))
		const most = 80 + 2000 * this.held
		const next = add(this.velocity, sub(now, this.velocity), share)
		this.ax = clamp((next[0] - this.velocity[0]) / step.dt, -most, most)
		this.az = clamp((next[2] - this.velocity[2]) / step.dt, -most, most)
		this.velocity = next
		this.middle = at
	}

	// The air around it: a blow's, and what streams up at somebody who falls. A jump never gets there.
	private feel(step: CloakStep) {
		const at = step.pose.chest[3]
		this.blew += step.dt
		const blast = this.blew < BLAST.lasts ? 1 : Math.exp(-(this.blew - BLAST.lasts) * BLAST.dies)
		this.wind = [this.blast.x * blast, 0, this.blast.z * blast]
		this.tall = soft(step.pose.chest[1][1], 0.3, 0.85)
		const falls = -this.velocity[1]
		const high = soft(at[1] - step.ground(at[0], at[2]), 2.9, 3.5)
		const drop = Number.max(soft(falls, 6.3, 8.6), soft(falls, 1, 3.2) * high)
		this.drop += (drop - this.drop) * (1 - Math.exp(-step.dt * (drop > this.drop ? 16 : 11)))
		const rises = Math.abs(this.velocity[1])
		this.up += (soft(rises, 1.5, 4) - this.up) * (1 - Math.exp(-step.dt * (rises > 1.5 ? 14 : 4)))
		// Lying down, the legs are as high as the shoulders.
		this.flat = Number.max(0, 0.16 - step.pose.chest[1][1]) * 3 * (1 - step.pose.empty)
		const turning = wrap(step.pose.yaw - this.raw) / step.dt
		this.raw = step.pose.yaw
		this.spin = turning * CARRY.share * soft(Math.abs(turning), CARRY.from, CARRY.to)
		this.yaw += wrap(step.pose.yaw - this.yaw) * (1 - Math.exp(-step.dt * 12))
		const duel = step.pose.isFighting && Math.hypot(step.pose.velocity[0], step.pose.velocity[2]) < 5 ? 1 : 0
		this.duel += (duel - this.duel) * (1 - Math.exp(-step.dt * 6))
		this.ripple = lerp(0.004, 0.012, soft(Math.hypot(this.velocity[0], this.velocity[2]), 0.8, 5.5))
	}

	step(step: CloakStep) {
		if (step.isFirst || !this.isReady) this.begin(step)
		const now = shouldersOf(step.pose.chest)
		this.accumulated += step.dt
		this.follow(step)
		this.feel(step)
		const count = Number.min(3, Math.floor(this.accumulated / STEP + 0.001))
		if (count > 0) {
			this.limbs = this.around.step(step.pose, this.duel, {isFirst: false})
			forRange(1, Number.increment(count), index => {
				this.hooks = Array.map(now, (to, column) => {
					const from = this.was[column] ?? to
					return add(from, sub(to, from), index / count)
				})
				this.solve(step.ground)
			})
			this.was = now
			this.accumulated = clamp(this.accumulated - count * STEP, 0, STEP)
		}
		this.points.set(Array.flatten(now))
		forRange(COLUMNS, this.knots.length, index => {
			const knot = this.knots[index]
			if (Predicate.isUndefined(knot)) return
			this.points[3 * index] = knot.x + knot.vx * this.accumulated
			this.points[Number.increment(3 * index)] = knot.y + knot.vy * this.accumulated
			this.points[3 * index + 2] = knot.z + knot.vz * this.accumulated
		})
	}
}
