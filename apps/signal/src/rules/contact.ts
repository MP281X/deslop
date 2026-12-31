// What stands round a body: where it may go, what it leans on, and how it comes out of what it touches.
import {Array, Number, Option, Struct, pipe} from 'effect'

import type {Body} from './body.ts'
import {exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Foot} from './foot.ts'
import type {Land, Ride} from './land.ts'
import {clamp, larger, lerp, smaller, smooth} from './math.ts'
import {Part} from './skeleton.ts'
import type {Solid} from './solid.ts'
import {Cut, Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {WIND_UNIT} from './weather.ts'

const STEP = 0.45
// Metres a step the body gives way to what its limbs touch.
const GIVE = 0.01
// How many limbs may lean at once, and how many things may stand near.
const MOST = 6
const TOUCHES = 12
// Metres by which the bounds of a body are wider than it is.
const MARGIN = 0.12
const THRICE = [0, 1, 2] as const
const HALVES = [0, 0.5, 1] as const
// Along the step of a blow.
const OVERHEAD = [-0.4, 0.1, 0.6, 1.1, 1.6] as const
const STRIDES = [0.35, 0.7, 1.0499999999999998, 1.4, 1.75, 2.1] as const
// How far every body's middle stays from a wall, whatever its size.
export const WIDE = 0.34
const EIGHTHS = Array.makeBy(8, index => (index * Math.PI) / 4)
const SIXTEENTHS = Array.makeBy(16, index => (index * Math.PI) / 8)
// Sums of a tenth, as a walk along them adds them up.
const TENTHS = Array.scan(Array.range(1, 21), 0.1, sum => sum + 0.1)
const DASHES = Array.scan(Array.range(1, 59), 0.1, sum => sum + 0.1)
// The ways round a corner, the side he slides to first, ever further back.
const TURNS = Array.makeBy(14, index => ({nth: 2 + Math.floor(index / 2), side: index % 2 === 0 ? 1 : -1}))

// Which limbs a round of coming out looks at: ever more of them.
function stageOf(nth: number) {
	if (nth > 10) return 2
	return nth > 2 ? 1 : 0
}

// Something the body leans on, and how far it stands off there.
export class Lean {
	at: number
	atX = 0
	atZ = 0
	firm = 0
	gave = false
	t = 0
	wait = 0.3
	x: number
	z: number

	constructor(x: number, z: number, at: number) {
		this.at = at
		this.x = x
		this.z = z
	}

	get gives() {
		return this.firm <= 0
	}

	give(by: number) {
		this.at -= by
	}

	yield(by: number) {
		this.give(by)
		this.gave = true
	}

	// Time goes by; where he walks away from it, it lets go of him.
	age(dt: number, options: {readonly leaves: boolean}) {
		this.firm -= dt
		if (!options.leaves) return
		this.t += dt
		if (this.t > 0.2) this.give(0.25 * dt)
	}

	// He came against it once more, there, that much too near.
	again(place: Vec, by: number) {
		if (this.gave) {
			this.gave = false
			this.firm = this.wait
			this.wait = smaller(3, this.wait * 2)
		}
		this.t = 0
		this.atX = place.x
		this.atZ = place.z
		this.at = larger(this.at, place.x * this.x + place.z * this.z + by)
	}

	keep(tape: Tape) {
		this.at = tape.num(this.at)
		this.atX = tape.num(this.atX)
		this.atZ = tape.num(this.atZ)
		this.firm = tape.num(this.firm)
		this.gave = tape.flag({on: this.gave})
		this.t = tape.num(this.t)
		this.wait = tape.num(this.wait)
		this.x = tape.num(this.x)
		this.z = tape.num(this.z)
		return this
	}
}

export type Touch = {readonly lean: Option.Option<Lean>; readonly x: number; readonly z: number}

function yields(touch: Touch) {
	return Option.exists(touch.lean, Struct.get('gives'))
}

class Bounds {
	x0 = 0
	x1 = 0
	y0 = 0
	y1 = 0
	z0 = 0
	z1 = 0

	start() {
		this.x0 = 1e9
		this.x1 = -1e9
		this.y0 = 1e9
		this.y1 = -1e9
		this.z0 = 1e9
		this.z1 = -1e9
	}

	add(place: Vec, radius: number) {
		this.x0 = smaller(this.x0, place.x - radius)
		this.x1 = larger(this.x1, place.x + radius)
		this.y0 = smaller(this.y0, place.y - radius)
		this.y1 = larger(this.y1, place.y + radius)
		this.z0 = smaller(this.z0, place.z - radius)
		this.z1 = larger(this.z1, place.z + radius)
	}

	// Two bodies whose bounds keep apart, each without its margin, touch nowhere.
	apart(other: Bounds) {
		return (
			other.x0 + 2 * MARGIN > this.x1 ||
			other.x1 - 2 * MARGIN < this.x0 ||
			other.y0 + 2 * MARGIN > this.y1 ||
			other.y1 - 2 * MARGIN < this.y0 ||
			other.z0 + 2 * MARGIN > this.z1 ||
			other.z1 - 2 * MARGIN < this.z0
		)
	}

	// Some of a part may lie in it.
	holds(part: Part) {
		const by = part.radius - MARGIN
		return (
			smaller(part.a.x, part.b.x) - by <= this.x1 &&
			larger(part.a.x, part.b.x) + by >= this.x0 &&
			smaller(part.a.y, part.b.y) - by <= this.y1 &&
			larger(part.a.y, part.b.y) + by >= this.y0 &&
			smaller(part.a.z, part.b.z) - by <= this.z1 &&
			larger(part.a.z, part.b.z) + by >= this.z0
		)
	}

	misses(solid: Solid) {
		return (
			solid.x0 > this.x1 ||
			solid.x1 < this.x0 ||
			solid.y0 > this.y1 ||
			solid.y1 < this.y0 ||
			solid.z0 > this.z1 ||
			solid.z1 < this.z0
		)
	}
}

export class Contact {
	// The way he is pressed back, and how much.
	press = 0
	readonly pressed = new Vec()
	touches: readonly Touch[] = []
	// Where he may go of where he wants to.
	readonly way = new Vec()

	private readonly asked = new Vec(1e9, 0, 0)
	private avoid = 0
	private readonly avoided = new Vec()
	private barred = 0
	private readonly body: Body
	private readonly box = new Bounds()
	// How often it was moved out of something, and when it was last measured and last found clear, in which stage.
	moves = 0
	private measured = -1
	private calmAt = -1
	private calm = -1
	private bumped = -1
	private readonly cut = new Cut()
	// All he may reach, and of those the ones next to him.
	close: readonly Solid[] = []
	private beside: readonly Solid[] = []
	private dt = 0.008
	private gave = 0
	private pent = 0
	private good = false
	private readonly goodAt = new Vec()
	private into = 0
	private readonly land: Land
	private leans: readonly Lean[] = []
	private level = 0
	private most = -1
	private readonly moved = new Vec()
	// Where the walls were looked for that `close` was taken from: on a rope that is a while ago.
	private readonly listed = new Vec(1e9, 0, 0)
	private readonly out = new Way()
	private readonly spare = new Way()
	private readonly place = new Vec()
	private readonly push = {deep: 0, down: 0, x: 0, z: 0}
	private readonly round = new Vec()
	private readonly seen = new Vec(1e9, 0, 0)
	private shifts = false
	private soft = false
	private stale = true
	private readonly sole = new Part(0.02)
	private readonly span = new Vec()
	private tight: readonly {readonly x: number; readonly z: number}[] = []
	private walls: readonly Solid[] = []

	constructor(body: Body, land: Land) {
		this.body = body
		this.land = land
	}

	lean(x: number, z: number) {
		this.touches = [...this.touches, {lean: Option.none(), x, z}]
	}

	forget() {
		this.pent = 0
		this.good = false
	}

	// Wide enough, whatever it looks like from here.
	trust(place: Vec) {
		this.good = true
		this.goodAt.set(place)
	}

	ride(by: Ride) {
		this.goodAt.x += by.dx
		this.goodAt.z += by.dz
	}

	private apartFrom(solid: Solid, margin: number) {
		return !solid.beside(this.body.place.x, this.body.place.z, margin)
	}

	// Part of the slope he is on, low enough to step on, or passed over in the air. The slope is taken at the nearest
	// point of the thing.
	over(solid: Solid, alt: number) {
		const y = this.body.place.y + alt
		// A foot in the air cannot step the last half metre up onto a thin rail.
		const step = alt > 0 && solid.name === 'rail' ? 0 : STEP
		if (y > solid.y1 - step - 0.01 || y + 1.75 < solid.y0) return true
		if (alt > 0 || solid.y1 > y + 1.4) return false
		const way = solid.away(this.body.place.x, this.body.place.z, this.spare)
		const up = -(way.x * this.body.ground.rail.x + way.z * this.body.ground.rail.z) * smaller(larger(0, way.d), 0.7)
		return this.body.place.y + this.body.ground.ride + up > solid.y1 - STEP
	}

	// The solids of the land round him, looked for anew when he has gone a little or when one of them moves.
	private gather(x: number, z: number) {
		this.seen.put(x, 0, z)
		this.walls = this.land.near(x, z, 9)
		this.shifts = Array.some(this.walls, solid => solid.moves)
		this.stale = true
	}

	private near(x: number, z: number) {
		this.asked.put(x, 0, z)
		this.listed.set(this.seen)
		this.stale = false
		// As far as his weapon comes.
		const reach = this.body.rig.build.weapon.gate ? 5 : 3.4
		this.close = Array.filter(this.walls, solid => {
			const dx = solid.centre.x - x
			const dz = solid.centre.z - z
			const far = solid.far + reach
			return dx * dx + dz * dz < far * far
		})
		this.beside = Array.filter(this.close, solid => solid.beside(x, z, 3.1))
	}

	// A rope takes him past walls faster than his own steps would find them, so it is asked at the start of each.
	survey() {
		const sx = this.body.place.x - this.seen.x
		const sz = this.body.place.z - this.seen.z
		if (sx * sx + sz * sz >= 1 || this.shifts) this.gather(this.body.place.x, this.body.place.z)
	}

	look() {
		this.survey()
		const dx = this.body.place.x - this.asked.x
		const dz = this.body.place.z - this.asked.z
		if (this.stale || dx * dx + dz * dz >= 0.01) this.near(this.body.place.x, this.body.place.z)
	}

	// Nothing higher than his chest stands between two places.
	clear(from: Vec, to: Vec, taller = 0) {
		const chest = this.body.place.y + 0.9 + taller
		return !Array.some(this.walls, solid => !solid.prop && solid.y1 > chest && this.cut.through(solid, from, to))
	}

	// How far he gets that way before a wall.
	runway(angle: number, far: number) {
		const x = exactSin(angle)
		const z = exactCos(angle)
		const walls = Array.filter(this.walls, solid => !this.over(solid, this.body.alt))
		for (const by of DASHES) {
			if (by >= far) return far
			this.place.put(this.body.place.x + x * by, 0, this.body.place.z + z * by)
			if (Array.some(walls, solid => solid.away(this.place.x, this.place.z, this.out).d < WIDE)) return by - 0.1
		}
		return far
	}

	// Too low above him to lift a blade overhead, here and where the step ends.
	roofed() {
		const x = exactSin(this.body.yaw)
		const z = exactCos(this.body.yaw)
		return Array.some(
			this.close,
			solid =>
				solid.y1 > this.body.place.y + 2 &&
				solid.y0 < this.body.place.y + 3.4 &&
				Array.some(
					OVERHEAD,
					by =>
						solid.gap(this.body.place.x + x * by, this.body.place.y + 2.7, this.body.place.z + z * by, this.out).d <
						0.75
				)
		)
	}

	// Out of the reach of everything that stands higher than a step.
	keepOff(place: Vec, margin: number) {
		for (const solid of this.close) {
			const way = solid.away(place.x, place.z, this.out)
			if (way.d < margin && !this.over(solid, this.body.alt)) {
				place.put(place.x + way.x * (margin - way.d), place.y, place.z + way.z * (margin - way.d))
			}
		}
	}

	// The highest thing right before him that is neither a step nor a wall.
	ledge(x: number, z: number, height: {readonly highest: number; readonly lowest: number; readonly speed: number}) {
		const gravity: number = this.body.feel.fall.gravity
		return Array.reduce(this.beside, {distance: Infinity, up: 0}, (lip, solid) => {
			const up = solid.y1 - this.body.place.y
			if (!Number.between(up, {maximum: height.highest, minimum: height.lowest})) return lip
			const way = solid.away(this.body.place.x, this.body.place.z, this.out)
			const into = -(way.x * x + way.z * z)
			if (into < 0.6) return lip
			// Start far enough ahead to clear the vertical face before it can cancel momentum.
			const lead = (Math.sqrt(2 * gravity * (up + 0.06)) - Math.sqrt(2 * gravity * (STEP + 0.06))) / gravity
			const distance = way.d / into
			if (distance >= lip.distance || way.d > 0.46 + height.speed * lead * into) return lip
			if (!solid.beside(this.body.place.x + x * distance, this.body.place.z + z * distance, 0.1)) return lip
			return {distance, up}
		})
	}

	// Standable ledge lip just above airborne feet for one-shot toe-catch.
	lip(x: number, z: number, feetY: number, height: {readonly highest: number; readonly lowest: number}) {
		return Array.reduce(this.beside, 0, (up, solid) => {
			if (!solid.stand) return up
			const high = solid.y1 - feetY
			if (high !== clamp(high, larger(up, height.lowest), height.highest) || this.apartFrom(solid, 0.58)) return up
			const way = solid.away(this.body.place.x, this.body.place.z, this.out)
			return way.d < 0.52 && way.x * x + way.z * z < -0.55 ? high : up
		})
	}

	// Wide enough to stand in, at a height: nothing nearer than a body, nor two things nearly that near on opposite sides.
	roomy(x: number, z: number, alt: number, tight = 0) {
		const radius = WIDE - tight
		const margin = radius + 0.07
		this.tight = []
		return Array.every(this.beside, solid => {
			if (this.over(solid, alt) || solid.y0 > this.body.place.y + alt + 1.2 || !solid.beside(x, z, margin)) {
				return true
			}
			const way = solid.away(x, z, this.out)
			if (way.d < radius - 0.03) return false
			if (way.d >= margin) return true
			if (Array.some(this.tight, other => other.x * way.x + other.z * way.z < -0.7)) return false
			this.tight = [...this.tight, {x: way.x, z: way.z}]
			return true
		})
	}

	// How far he could walk from a place in a direction, up to so far. Where it is tighter than he is wide he gets out of
	// it first.
	room(from: Vec, x: number, z: number, far: number) {
		const tight = Array.reduce(this.beside, 0, (most, solid) =>
			this.over(solid, 0) || this.apartFrom(solid, 0.4)
				? most
				: larger(most, WIDE - 0.02 - solid.away(from.x, from.z, this.out).d)
		)
		this.level = this.body.place.y
		for (const d of TENTHS) {
			if (d > far + 0.01) return far
			const ax = from.x + x * d
			const az = from.z + z * d
			if (!this.roomy(ax, az, 0, d < 0.5 ? smaller(tight, 0.2) : 0)) return d - 0.1
			const floor = this.body.ground.height(ax, az, this.level)
			if (!(Math.abs(floor - this.level) < 0.5)) return d - 0.1
			this.level = floor
		}
		return far
	}

	// Pushing on at a corner or the end of a wall, he goes round it if the way on is free again within a step or two.
	// Before a long wall he stands.
	private aside(dt: number) {
		const speed = exactHypot(this.body.want.x, this.body.want.z)
		if (speed < 0.5 || this.body.act.on || this.body.alt > 0) {
			this.avoid = 0
			return this.body.want
		}
		const x = this.body.want.x / speed
		const z = this.body.want.z / speed
		if (this.avoid > 0) {
			this.avoid -= dt
			if (x * this.avoided.x + z * this.avoided.z > 0.7 && this.room(this.body.place, x, z, 0.5) < 0.5) {
				const length = exactHypot(this.round.x, this.round.z)
				const share = speed / (length === 0 ? 1 : length)
				this.round.x *= share
				this.round.z *= share
				return this.round
			}
			this.avoid = 0
		}
		if (this.barred < 0.2) return this.body.want
		this.barred = 0
		return this.goRound(x, z, speed) ? this.round : this.body.want
	}

	private goRound(x: number, z: number, speed: number) {
		const side = this.pressed.x * z - this.pressed.z * x > 0 ? -1 : 1
		const ways = Array.map(TURNS, turn => {
			const angle = (turn.nth * (turn.side * side) * Math.PI) / 12
			const wx = x * exactCos(angle) + z * exactSin(angle)
			const wz = z * exactCos(angle) - x * exactSin(angle)
			return {free: this.room(this.body.place, wx, wz, 2.1), x: wx, z: wz}
		})
		for (const d of STRIDES) {
			for (const way of ways) {
				this.place.put(this.body.place.x + way.x * d, 0, this.body.place.z + way.z * d)
				if (way.free >= d - 0.01 && this.room(this.place, x, z, 0.6) >= 0.6) {
					this.round.put(way.x * speed, 0, way.z * speed)
					this.avoid = 0.15 + (d / speed) * 1.6
					this.avoided.put(x, 0, z)
					return true
				}
			}
		}
		return false
	}

	private free(x: number, z: number, speed: number) {
		return Array.every(
			this.touches,
			touch => (this.soft && yields(touch)) || !(x * touch.x + z * touch.z < -0.02 * speed)
		)
	}

	// Along the one of the things he touches that leaves the most of the way.
	private along(want: Vec, speed: number) {
		this.way.x = 0
		this.way.z = 0
		this.into = 0
		for (const touch of this.touches) this.follow(touch, want, speed)
	}

	private follow(touch: Touch, want: Vec, speed: number) {
		const d = want.x * touch.x + want.z * touch.z
		if (d >= 0 || (this.soft && yields(touch))) return
		if (-d > this.into) {
			this.into = -d
			this.pressed.put(touch.x, 0, touch.z)
		}
		const x = want.x - touch.x * d
		const z = want.z - touch.z * d
		const left = x * want.x + z * want.z
		if (left > this.most && this.free(x, z, speed)) {
			this.most = left
			this.way.put(x, this.way.y, z)
		}
	}

	// Where only his own lean on something is in the way, that gives in.
	private giveIn(want: Vec, speed: number, dt: number) {
		if (!Array.some(this.touches, yields)) return
		this.soft = true
		if (this.free(want.x, want.z, speed)) {
			this.way.set(want)
			this.into = 0
			this.most = speed * speed
		} else {
			this.along(want, speed)
		}
		if (this.most <= 0.1 * speed * speed) return
		for (const touch of this.touches) {
			if (this.way.x * touch.x + this.way.z * touch.z < 0) {
				pipe(
					touch.lean,
					Option.filter(Struct.get('gives')),
					Option.map(lean => lean.yield(2 * dt))
				)
			}
		}
	}

	// Slopes, shallow water, slick rain slopes and exposed cliff/bridge wind (fading cleanly to neutral in combat).
	private environment() {
		const flat = exactHypot(this.way.x, this.way.z)
		if (flat <= 0.01) return
		const dx = this.way.x / flat
		const dz = this.way.z / flat
		const grade = dx * this.body.ground.rail.x + dz * this.body.ground.rail.z
		// A horizontal metre costs hypot(1, grade) metres along the ascent.
		const tangent = grade > 0 ? 1 / exactHypot(1, grade) : 1
		if (this.body.kind.foe) {
			const share = tangent * (1 - 0.15 * smooth(grade, 0.12, 0.5))
			this.way.x *= share
			this.way.z *= share
			return
		}

		const slopeScale =
			grade >= 0
				? 1 -
					(0.15 + 0.1 * this.body.slickness) *
						smooth(grade, 0.12, 0.5) *
						larger(this.body.envBlend, smooth(grade, 0.42, 0.58))
				: 1 + (0.11 + 0.05 * this.body.slickness) * smooth(-grade, 0.12, 0.5) * this.body.envBlend
		const waterScale =
			this.body.waterDepth - this.body.alt > 0.04
				? lerp(1, lerp(0.89, 0.51, smooth(this.body.waterDepth - this.body.alt, 0.04, 0.8)), this.body.envBlend)
				: 1
		// Purely scalar tailwind/headwind along movement direction — zero lateral push near ledges.
		const windScale =
			1 +
			0.05 *
				(dx * WIND_UNIT.x + dz * WIND_UNIT.z) *
				this.body.exposure *
				(0.45 + 0.55 * this.body.windGust) *
				this.body.envBlend
		const share = tangent * slopeScale * waterScale * (grade > 0 ? smaller(1, windScale) : windScale)
		this.way.x *= share
		this.way.z *= share
	}

	// Where it may go: what a wall takes away is not run against.
	private avoidEdge() {
		if (this.body.kind.foe && !this.body.act.on && this.body.alt <= 0 && this.body.leaps === 0) {
			const l = exactHypot(this.body.want.x, this.body.want.z)
			const at: Vec = this.body.place
			if (
				l > 0.3 &&
				this.body.ground.height(at.x + (this.body.want.x / l) * 0.6, at.z + (this.body.want.z / l) * 0.6, at.y) <
					Number.decrement(at.y)
			) {
				this.body.want.put(0, 0, 0)
			}
		}
	}
	steer(dt: number) {
		this.avoidEdge()
		const want = this.aside(dt)
		const speed = exactHypot(want.x, want.z)
		this.way.set(want)
		this.into = 0
		this.most = -1
		this.soft = false
		if (!this.free(want.x, want.z, speed)) {
			this.along(want, speed)
			if (this.most < 0.1 * speed * speed) this.giveIn(want, speed, dt)
		}
		const length = exactHypot(this.way.x, this.way.z)
		const stands = this.into > 0 && length < 0.32 * speed
		this.barred = stands && speed > 0.5 && !this.body.act.on && this.body.alt <= 0 ? this.barred + dt : 0
		if (stands) {
			this.way.x = 0
			this.way.z = 0
		} else if (this.into > 0) {
			const share = smaller(speed, length * 1.25) / length
			this.way.x *= share
			this.way.z *= share
		}
		if (length > 0.1 && this.body.alt <= 0) this.environment()
		const share = stands ? 1 : 0.6
		const press = this.into > 0 && !this.body.act.on ? (this.into / speed) * share : 0
		this.press += (press - this.press) * (1 - exactExp(-dt * 14))
	}

	// Walls stop only the part of the way that goes into them.
	block(dt: number) {
		this.dt = dt
		this.touches = []
		this.look()
		for (const nth of THRICE) {
			for (const solid of this.beside) this.stop(solid, nth)
		}
		this.leanOn(dt)
		this.stay(dt)
	}

	private stop(solid: Solid, nth: number) {
		if (this.apartFrom(solid, 0.4) || this.over(solid, this.body.alt)) return
		solid.away(this.body.place.x, this.body.place.z, this.out)
		const d: number = this.out.d
		const x: number = this.out.x
		const z: number = this.out.z
		if (d >= WIDE + 0.015) return
		if (d < WIDE) {
			this.body.place.x += x * (WIDE - d)
			this.body.place.z += z * (WIDE - d)
		}
		const speed = this.body.velocity.x * x + this.body.velocity.z * z
		if (speed < 0) {
			if (!solid.prop && speed < -5) {
				if (this.body.time - this.bumped > 0.3) {
					this.span.put(this.body.place.x - x * WIDE, 1.1 * this.body.k, this.body.place.z - z * WIDE)
					this.body.bump(this.span, this.moved.put(x, 0, z), -speed / 8)
				}
				this.bumped = this.body.time
			}
			this.body.velocity.x -= x * speed
			this.body.velocity.z -= z * speed
		}
		if (nth === 0) this.lean(x, z)
	}

	// Where trunk or head touched something, the body keeps that much further away for a while: it leans on it and stands
	// still.
	private leanOn(dt: number) {
		if (this.body.leaps === 1 && this.body.alt > 0) this.leans = []
		this.gave = 0
		this.moved.put(0, 0, 0)
		if (Array.isReadonlyArrayEmpty(this.leans)) return
		this.leans = Array.reverse(Array.filter(Array.reverse(this.leans), lean => this.holds(lean, dt)))
	}

	private holds(lean: Lean, dt: number) {
		const d = this.body.place.x * lean.x + this.body.place.z * lean.z
		lean.age(dt, {leaves: this.body.want.x * lean.x + this.body.want.z * lean.z > -0.05})
		if (
			d > lean.at + 0.3 ||
			lean.t > 2 ||
			Math.abs((this.body.place.x - lean.atX) * lean.z - (this.body.place.z - lean.atZ) * lean.x) > 0.2
		) {
			return false
		}
		if (d > lean.at + 0.03) return true
		const by = clamp(lean.at - d, 0, GIVE - this.gave)
		this.gave += by
		this.body.place.x += lean.x * by
		this.body.place.z += lean.z * by
		const speed = this.body.velocity.x * lean.x + this.body.velocity.z * lean.z
		if (speed < 0 && d < lean.at + 0.004) {
			this.body.velocity.x -= lean.x * speed
			this.body.velocity.z -= lean.z * speed
		}
		this.touches = [...this.touches, {lean: Option.some(lean), x: lean.x, z: lean.z}]
		return true
	}

	// Just off a drop, the ledge still overlaps his heels. Don't pull him
	// back into it if there's room to land one body radius ahead.
	private clearsDrop() {
		if (this.goodAt.y <= this.body.place.y + STEP) return false
		const speed = exactHypot(this.body.velocity.x, this.body.velocity.z)
		if (speed <= 0.5) return false
		const ahead = WIDE / speed
		return this.roomy(
			this.body.place.x + this.body.velocity.x * ahead,
			this.body.place.z + this.body.velocity.z * ahead,
			0
		)
	}

	// A gap too narrow for a body is not entered: back to the last place that was wide enough. Falling towards one, it
	// comes down beside it.
	private stay(dt: number) {
		if (!this.good) {
			this.good = true
			this.goodAt.set(this.body.place)
		}
		if (this.roomy(this.body.place.x, this.body.place.z, this.body.alt)) {
			if (this.body.alt <= 0 || this.roomy(this.body.place.x, this.body.place.z, 0)) {
				this.goodAt.set(this.body.place)
				this.pent = 0
				return
			}
			if (this.body.vy > 0 || this.clearsDrop()) return
		}
		if (!this.roomy(this.goodAt.x, this.goodAt.z, larger(0, this.goodAt.y - this.body.place.y))) {
			this.goodAt.y = this.body.place.y
			this.seek()
		}
		const x = this.body.place.x - this.goodAt.x
		const z = this.body.place.z - this.goodAt.z
		const length = exactHypot(x, z)
		if (this.escape(dt)) return
		if (length < 0.001) return
		const by = this.body.alt > 0 ? 0.07 : GIVE + exactHypot(this.body.velocity.x, this.body.velocity.z) * dt
		const share = smaller(1, by / length)
		this.body.place.x -= x * share
		this.body.place.z -= z * share
		const speed = (this.body.velocity.x * x + this.body.velocity.z * z) / length
		if (speed <= 0) return
		this.body.velocity.x -= (x / length) * speed
		this.body.velocity.z -= (z / length) * speed
		if (this.body.alt <= 0) this.lean(-x / length, -z / length)
	}

	// Even a few millimetres of retreat can cancel the entire next step.
	private escape(dt: number) {
		if (this.body.kind.foe || this.body.alt > 0 || this.body.act.on) return false
		if (exactHypot(this.body.want.x, this.body.want.z) <= 0.5) return false
		this.pent += dt
		return this.pent > 0.3 && this.pent - dt <= 0.3 && this.above()
	}

	// Fallen between opposing walls with neither space to retreat nor a way over.
	get trapped() {
		return this.pent > 0.6 && this.body.alt <= 0 && !this.body.act.on
	}

	private above() {
		const at: Vec = this.body.place
		for (const up of [0.9, 0.5]) {
			for (const d of Array.filter(TENTHS, length => length >= 0.3 && length < 1.6)) {
				for (const angle of SIXTEENTHS) {
					const x = at.x + exactSin(angle) * d
					const z = at.z + exactCos(angle) * d
					const h = this.body.ground.height(x, z, at.y + up) - at.y
					const ahead = this.body.ground.height(x + exactSin(angle) * 0.2, z + exactCos(angle) * 0.2, at.y + up)
					if (
						h > -0.7 &&
						h < up - 0.05 &&
						Math.abs(ahead - at.y - h) < 0.12 &&
						this.roomy(x, z, h) &&
						this.roomy(x, z, up) &&
						this.roomy((x + at.x) / 2, (z + at.z) / 2, up)
					) {
						this.goodAt.put(x, at.y + h, z)
						this.pent = 0
						this.body.alt = 0.001
						this.body.vy = Math.sqrt(2 * this.body.feel.fall.gravity * (up + 0.05))
						this.body.velocity.put(0, 0, 0)
						this.body.start('leap')
						this.body.tell('jump', at, 1)
						return true
					}
				}
			}
		}
		return false
	}

	private seek() {
		for (const d of TENTHS) {
			if (d >= 1.6) return
			for (const angle of SIXTEENTHS) {
				const x = this.body.place.x + exactSin(angle) * d
				const z = this.body.place.z + exactCos(angle) * d
				if (this.roomy(x, z, 0, -0.06)) {
					this.goodAt.put(x, this.body.place.y, z)
					return
				}
			}
		}
	}

	// Who reels at an edge catches himself on this side of it: wherever a knee or a foot would find nothing, or a wall, he
	// is drawn away from.
	inwards(dt: number) {
		const rest = exactHypot(this.body.velocity.x, this.body.velocity.z) / (2 * this.body.act.def.grip)
		const x = this.body.place.x + this.body.velocity.x * rest
		const z = this.body.place.z + this.body.velocity.z * rest
		this.round.put(0, 0, 0)
		for (const turn of EIGHTHS) {
			const s = exactSin(this.body.yaw + turn)
			const c = exactCos(this.body.yaw + turn)
			if (
				this.body.ground.height(x + s * 0.62 * this.body.k, z + c * 0.62 * this.body.k, this.body.place.y + 0.5) <
				this.body.place.y - 0.42
			) {
				this.round.x -= s
				this.round.z -= c
			}
		}
		if (exactHypot(this.round.x, this.round.z) < 0.3) this.wallBehind()
		const length = exactHypot(this.round.x, this.round.z)
		if (length < 0.02) return
		this.round.x /= length
		this.round.z /= length
		const speed = this.body.velocity.x * this.round.x + this.body.velocity.z * this.round.z
		const by = clamp((length < 0.3 ? length * 8 : 2.4) - speed, 0, 26 * dt)
		this.body.velocity.x += this.round.x * by
		this.body.velocity.z += this.round.z * by
	}

	// Nor does he go down with a wall where his hind foot has to be: he comes off it by what the foot lacks.
	private wallBehind() {
		this.round.put(0, 0, 0)
		this.body.local(this.place, (this.body.act.def.kneel === 0 ? 0.17 : -0.17) * this.body.k, -0.66 * this.body.k)
		for (const solid of this.close) {
			const way = solid.away(this.body.place.x + this.place.x, this.body.place.z + this.place.z, this.out)
			const lacks = 0.16 * this.body.k - way.d
			if (lacks > larger(0.02, exactHypot(this.round.x, this.round.z)) && !this.over(solid, this.body.alt)) {
				this.round.put(way.x * lacks, 0, way.z * lacks)
			}
		}
	}

	// Two that face each other and leave no room between them meet in the middle.
	private leanAgain(lean: Lean, by: number) {
		lean.again(this.body.place, by)
		for (const other of this.leans) {
			const lacks =
				lean.at + other.at + (other.x + lean.x) * -this.body.place.x + (other.z + lean.z) * -this.body.place.z
			if (lacks > 0 && other.x * lean.x + other.z * lean.z < -0.6) {
				lean.give(lacks / 2)
				other.give(lacks / 2)
			}
		}
	}

	// Moved out of something in the same step.
	private brace(x: number, z: number, deep: number) {
		const by = exactHypot(x, z)
		if (by < 1e-6) return
		const nx = x / by
		const nz = z / by
		if (!Array.some(this.leans, lean => lean.x * nx + lean.z * nz > 0.85) && this.leans.length < MOST) {
			this.leans = [...this.leans, new Lean(nx, nz, this.body.place.x * nx + this.body.place.z * nz + by)]
		}
		pipe(
			this.leans,
			Array.findFirst(lean => lean.x * nx + lean.z * nz > 0.85),
			Option.map(lean => this.leanAgain(lean, by))
		)
		// Slowly, but never deeper than a finger: past that it comes out as fast as it went in. What counts is how far it is
		// moved in all, not the way there.
		const along = this.moved.x * nx + this.moved.z * nz
		const top = 0.045 + exactHypot(this.body.velocity.x, this.body.velocity.z) * this.dt
		const room = along * along - this.moved.x * this.moved.x - this.moved.z * this.moved.z + top * top
		const far = larger(0, Math.sqrt(larger(0, room)) - along)
		const slow = (this.body.act.def.lying ? 0.04 : GIVE) - this.gave
		const fast = smaller(far, by * (1 - 0.012 / larger(deep, 0.012)))
		const step = smaller(by, larger(0, larger(slow, fast)))
		// Shoulders may yield to a wall but never force the centre into a narrower gap.
		const at = this.body.place
		if (!this.roomy(at.x + nx * step, at.z + nz * step, this.body.alt) && this.roomy(at.x, at.z, this.body.alt)) return
		this.gave += step
		this.moved.x += nx * step
		this.moved.z += nz * step
		this.body.shove(x, z, step / by)
	}

	// How deep the parts stand in a solid, and the shortest way out. A roof presses the trunk of who jumps down: `trunk` is
	// how many of the parts that are.
	private deepest(solid: Solid, parts: readonly Part[], trunk: number) {
		this.push.deep = 0.001
		const nth = {at: 0}
		for (const part of parts) {
			for (const share of HALVES) this.sink(solid, part, share, {trunk: nth.at < trunk})
			nth.at += 1
		}
		return this.push.deep > 0.001
	}

	private sink(solid: Solid, part: Part, share: number, options: {readonly trunk: boolean}) {
		this.span.between(part.a, part.b, share)
		solid.gap(this.span.x, this.span.y, this.span.z, this.out)
		const deep = part.radius * 0.95 - this.out.d
		if (deep <= this.push.deep) return
		this.push.down = 0
		if (this.body.alt > 0 && options.trunk && this.out.y < -0.6) {
			this.push.down = deep
			this.push.deep = deep
			return
		}
		const flat = exactHypot(this.out.x, this.out.z)
		const behind =
			(this.body.place.x - this.span.x + this.out.x * this.out.d) * this.out.x +
				(this.body.place.z - this.span.z + this.out.z * this.out.d) * this.out.z <
			0
		const beyond = flat < 0.3 || this.out.d < 0 || behind
		if (beyond) {
			solid.exit(this.span.x, this.span.z, this.body.place, this.out)
			if (this.out.d > 9) return
		}
		const past = this.out.d < 0 ? deep / (part.radius * 0.95 - this.out.d) : 1
		const length = beyond ? past : flat
		this.push.deep = deep
		this.push.x = (this.out.x / length) * deep
		this.push.z = (this.out.z / length) * deep
	}

	// Something moved it: what is known of where it stands is old.
	stir() {
		this.moves += 1
	}

	get outline() {
		if (this.measured !== this.moves) this.measure({arms: false})
		return this.box
	}

	private measure(options: {readonly arms: boolean}) {
		this.measured = this.moves
		this.box.start()
		for (const part of this.body.rig.solids) {
			this.box.add(part.a, part.radius + MARGIN)
			this.box.add(part.b, part.radius + MARGIN)
		}
		if (!options.arms) return
		for (const part of this.body.rig.armHurts) {
			this.box.add(part.a, 0.2)
			this.box.add(part.b, 0.2)
		}
	}

	// Head, trunk and legs out of what stands there. Thrown or lying, the arms are in the way too. Nobody looks again
	// where he was clear and has not been moved since. Afterwards his solid parts are where he is.
	clean(nth: number) {
		const stage = stageOf(nth)
		if (nth === 0) {
			this.stir()
		} else if (this.calm === stage && this.calmAt === this.moves) {
			return false
		}
		const arms = this.body.act.def.lying || this.body.act.def.grip > 0
		if (arms) this.body.rig.hurt()
		else if (nth === 0) this.body.rig.solid()
		this.measure({arms})
		const met = {any: false}
		for (const solid of this.close) {
			if (!this.box.misses(solid) && this.cleanOff(solid, nth, {arms})) met.any = true
		}
		if (met.any) {
			if (arms) this.body.rig.solid()
			this.stir()
			return true
		}
		this.calm = stage
		this.calmAt = this.moves
		return false
	}

	private cleanOff(solid: Solid, nth: number, options: {readonly arms: boolean}) {
		if (this.over(solid, this.body.alt)) return false
		const trunk = this.cleanTrunk(solid, nth)
		const arms = options.arms && this.cleanArms(solid)
		const legs = nth <= 10 && this.cleanLegs(solid, nth)
		return trunk || arms || legs
	}

	private cleanTrunk(solid: Solid, nth: number) {
		if (
			this.body.leaps === 1 &&
			this.body.alt > 0 &&
			solid.y1 <= this.body.place.y + this.body.alt + 1.3 &&
			solid.y1 <= this.body.ledge + 0.15
		) {
			return false
		}
		const middle = nth > 2 ? this.body.rig.core : this.body.rig.upper
		if (!this.deepest(solid, nth > 10 ? this.body.rig.solids : middle, 4)) {
			return false
		}
		if (this.push.down > 0) {
			this.body.duck(this.push.down)
			return true
		}
		const x: number = this.push.x
		const z: number = this.push.z
		this.brace(x, z, nth < 11 && this.deepest(solid, this.body.rig.core, 4) ? this.push.deep : 0)
		return true
	}

	private cleanArms(solid: Solid) {
		const arms = this.deepest(solid, this.body.rig.armHurts, 0)
		if (arms) {
			this.brace(this.push.x, this.push.z, this.push.deep)
			this.body.rig.hurt()
		}
		return Array.reduce(this.body.feet.pair, arms, (any, foot) => {
			this.sole.set(foot.leg.foot.at, foot.leg.toe.at)
			if (!this.deepest(solid, [this.sole], 1)) return any
			this.setBeside(foot, 1)
			return true
		})
	}

	// A lower leg goes round it alone: the foot is set beside it.
	private cleanLegs(solid: Solid, nth: number) {
		return Array.reduce(this.body.feet.pair, false, (any, foot) => {
			const shin = this.cleanLeg(solid, foot, 1)
			const thigh = nth > 2 && this.cleanLeg(solid, foot, 1.6)
			return any || shin || thigh
		})
	}

	private cleanLeg(solid: Solid, foot: Foot, share: number) {
		if (!this.deepest(solid, [share === 1 ? foot.leg.solidShin : foot.leg.solidThigh], 0)) return false
		this.setBeside(foot, share)
		this.body.rig.solid()
		return true
	}

	private setBeside(foot: Foot, share: number) {
		this.span.put(this.push.x * share, 0, this.push.z * share)
		foot.ankle.add(this.span)
		foot.from.add(this.span)
		if (foot.down) {
			foot.ball.add(this.span)
			foot.ball.put(foot.ball.x, this.body.ground.sole(foot), foot.ball.z)
		}
		if (foot.hung) foot.hanging.add(this.span)
		foot.leg.stand(this.body.rig, foot)
	}

	private keepTouch(tape: Tape, index: number) {
		const touch: Touch = this.touches[index] ?? {lean: Option.none(), x: 0, z: 0}
		const x = tape.num(touch.x)
		const z = tape.num(touch.z)
		// As many as there are: it leans on none of them.
		const nth = Array.takeWhile(this.leans, lean => !Option.contains(touch.lean, lean)).length
		return {lean: Array.get(this.leans, tape.num(nth)), x, z} satisfies Touch
	}

	// What he remembers of where he last looked round is kept as places: the same lists are found there again.
	private keepWalls(tape: Tape) {
		const seenX = tape.num(this.seen.x)
		const seenZ = tape.num(this.seen.z)
		const askedX = tape.num(this.asked.x)
		const askedZ = tape.num(this.asked.z)
		const listedX = tape.num(this.listed.x)
		const listedZ = tape.num(this.listed.z)
		const stale = tape.flag({on: this.stale})
		if (!tape.loads) return
		this.gather(listedX, listedZ)
		this.near(askedX, askedZ)
		if (stale) this.gather(seenX, seenZ)
	}

	keep(tape: Tape) {
		this.avoid = tape.num(this.avoid)
		tape.vec(this.avoided)
		this.barred = tape.num(this.barred)
		this.bumped = tape.num(this.bumped)
		// On a rope nothing stops him, so these are the last step's that did.
		this.dt = tape.num(this.dt)
		this.gave = tape.num(this.gave)
		tape.vec(this.moved)
		this.good = tape.flag({on: this.good})
		this.pent = tape.num(this.pent)
		tape.vec(this.goodAt)
		this.press = tape.num(this.press)
		tape.vec(this.pressed)
		tape.vec(this.round)
		tape.vec(this.way)
		const leans = tape.num(this.leans.length)
		const all = Array.makeBy(MOST, index => (this.leans[index] ?? new Lean(0, 0, 0)).keep(tape))
		this.leans = Array.take(all, leans)
		const touches = tape.num(smaller(this.touches.length, TOUCHES))
		const every = Array.makeBy(TOUCHES, index => this.keepTouch(tape, index))
		this.touches = Array.take(every, touches)
		this.keepWalls(tape)
	}
}
