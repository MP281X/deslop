// What stands round a body: the solids near it, which of them it can step over, and how much room they leave.
import {Array, Filter, Option, Number, Predicate, pipe} from 'effect'

import type {Body} from './body.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land} from './land.ts'
import {clamp, larger, smaller} from './math.ts'
import {Cut, Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {structureOf} from './structures.ts'
import type {Tape} from './tape.ts'
import {Faces} from './terrain.ts'
import {Vec} from './vector.ts'

// Along the step of a blow.
const OVERHEAD = [-0.4, 0.1, 0.6, 1.1, 1.6] as const
// How far from him the things next to him are all there is.
const CLOSE = 2.2

// Sums of a tenth, as a walk along them adds them up: as far as his walls are known.
export const TENTHS = Array.scan(Array.range(1, 89), 0.1, sum => sum + 0.1)

export type Rise = {readonly highest: number; readonly lowest: number}

export class Walls {
	protected readonly body: Body
	// All he may reach, and of those the ones next to him.
	close: readonly Solid[] = []
	protected beside: readonly Solid[] = []
	protected readonly out = new Way()
	protected readonly place = new Vec()
	private readonly cut = new Cut()
	private readonly land: Land
	private level = 0
	private readonly spare = new Way()
	private readonly faces = new Faces()
	private walls: readonly Solid[] = []
	// Where the land was asked for its walls, where `close` was taken from them, and which they were then: on a rope that
	// is a while ago.
	private readonly seen = new Vec(1e9, 0, 0)
	private readonly asked = new Vec(1e9, 0, 0)
	private readonly listed = new Vec(1e9, 0, 0)
	private stale = true
	private surveyed: unknown
	hanging: readonly Solid[] = []

	constructor(body: Body, land: Land) {
		this.body = body
		this.land = land
	}

	// Too far from it to touch it, or over it.
	protected clearOf(solid: Solid, alt: number) {
		return !solid.beside(this.body.place.x, this.body.place.z, 0.4) || this.over(solid, alt)
	}

	// Part of the slope he is on, low enough to step on, or passed over in the air. The slope is taken at the nearest
	// point of the thing.
	over(solid: Solid, alt: number) {
		const y = this.body.place.y + alt
		// A foot in the air cannot step the last half metre up onto a thin rail.
		const step = alt > 0 && structureOf(solid).thin ? 0 : this.body.feel.ground.step
		if (y > solid.y1 - step - 0.01 || y + 1.75 < solid.y0) return true
		if (alt > 0 || solid.y1 > y + 1.4) return false
		const way = solid.away(this.body.place.x, this.body.place.z, this.spare)
		const up = -(way.x * this.body.ground.rail.x + way.z * this.body.ground.rail.z) * smaller(larger(0, way.d), 0.7)
		return this.body.place.y + this.body.ground.ride + up > solid.y1 - this.body.feel.ground.step
	}

	private gather(x: number, z: number) {
		this.seen.put(x, 0, z)
		const wreck = Option.getOrUndefined(this.land.breakage)
		this.surveyed = wreck?.removed
		const [hanging, walls] = Array.partition(
			wreck?.around({x, z}, 9) ?? this.land.near(x, z, 9),
			Filter.fromPredicate(wall => wall.stock?.hanging === true)
		)
		this.walls = wreck?.intact === false ? Array.filter(walls, wreck.stands) : walls
		this.hanging = hanging
		this.stale = true
	}

	private near(x: number, z: number) {
		this.asked.put(x, 0, z)
		this.listed.set(this.seen)
		this.stale = false
		this.close = Array.filter(this.walls, solid => {
			const dx = solid.centre.x - x
			const dz = solid.centre.z - z
			const far = solid.far + this.body.rig.build.weapon.reach
			return dx * dx + dz * dz < far * far
		})
		this.beside = Array.filter(this.close, solid => solid.beside(x, z, 3.1))
	}

	private since(place: Vec) {
		return (this.body.place.x - place.x) ** 2 + (this.body.place.z - place.z) ** 2
	}

	// Asked anew when he has gone a little. A rope takes him past walls faster than his own steps
	// would find them, so this comes at the start of each.
	survey() {
		// Destruction changes the list at the saved survey points, not where
		// he stood when he looked. A join on the very tick of the blow rebuilds
		// those same lists in keep(), before the next step.
		if (
			Predicate.isNotUndefined(this.surveyed) &&
			Option.getOrUndefined(this.land.breakage)?.removed !== this.surveyed
		) {
			this.rebuild(this.listed.x, this.listed.z, this.asked.x, this.asked.z)
		}
		if (this.since(this.seen) >= 1) this.gather(this.body.place.x, this.body.place.z)
	}

	look() {
		this.survey()
		if (this.stale || this.since(this.asked) >= 0.01) this.near(this.body.place.x, this.body.place.z)
	}

	// Nothing higher than his chest stands between two places.
	clear(from: Vec, to: Vec, taller = 0) {
		const chest = this.body.place.y + 0.9 + taller
		return !Array.some(this.walls, solid => solid.y1 > chest && this.cut.through(solid, from, to))
	}

	// How far he gets that way before a wall.
	runway(angle: number, far: number) {
		const x = exactSin(angle)
		const z = exactCos(angle)
		const walls = Array.filter(this.walls, solid => !this.over(solid, this.body.alt))
		for (const by of TENTHS) {
			if (by >= far) return far
			this.place.put(this.body.place.x + x * by, 0, this.body.place.z + z * by)
			if (Array.some(walls, solid => solid.away(this.place.x, this.place.z, this.out).d < BODY_RADIUS)) return by - 0.1
		}
		return far
	}

	// Too low above him to lift a blade overhead, here and where the step ends.
	roofed() {
		const at: Vec = this.body.place
		const x = exactSin(this.body.yaw)
		const z = exactCos(this.body.yaw)
		return pipe(
			this.close,
			Array.filter(solid => solid.y1 > at.y + 2 && solid.y0 < at.y + 3.4),
			Array.some(solid =>
				Array.some(OVERHEAD, by => solid.gap(at.x + x * by, at.y + 2.7, at.z + z * by, this.out).d < 0.75)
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
	ledge(x: number, z: number, height: Rise & {readonly speed: number}) {
		const gravity: number = this.body.feel.fall.gravity
		return Array.reduce(this.beside, {distance: Infinity, up: 0}, (lip, solid) => {
			const up = solid.y1 - this.body.place.y
			if (!Number.between(up, {maximum: height.highest, minimum: height.lowest})) return lip
			const way = solid.away(this.body.place.x, this.body.place.z, this.out)
			const into = -(way.x * x + way.z * z)
			if (into < 0.6) return lip
			// Start far enough ahead to clear the vertical face before it can cancel momentum.
			const lead =
				(Math.sqrt(2 * gravity * (up + 0.06)) - Math.sqrt(2 * gravity * (this.body.feel.ground.step + 0.06))) / gravity
			const distance = way.d / into
			if (distance >= lip.distance || way.d > 0.46 + height.speed * lead * into) return lip
			const at: Vec = this.body.place
			return solid.beside(at.x + x * distance, at.z + z * distance, 0.1) ? {distance, up} : lip
		})
	}

	// Standable ledge lip just above airborne feet for one-shot toe-catch.
	lip(x: number, z: number, feetY: number, height: Rise) {
		return Array.reduce(this.beside, 0, (up, solid) => {
			const high = solid.y1 - feetY
			if (!solid.stand || high !== clamp(high, larger(up, height.lowest), height.highest)) return up
			if (!solid.beside(this.body.place.x, this.body.place.z, 0.58)) return up
			const way = solid.away(this.body.place.x, this.body.place.z, this.out)
			return way.d < 0.52 && way.x * x + way.z * z < -0.55 ? high : up
		})
	}

	// Wide enough to stand in, at a height: nothing nearer than a body, nor two things nearly that near on opposite sides.
	roomy(x: number, z: number, alt: number, tight = 0) {
		const radius = BODY_RADIUS - tight
		const margin = radius + 0.07
		this.faces.clear()
		const at: Vec = this.body.place
		return Array.every(exactHypot(x - at.x, z - at.z) > CLOSE ? this.walls : this.beside, solid => {
			if (!solid.beside(x, z, margin) || solid.y0 > at.y + alt + 1.2 || this.over(solid, alt)) return true
			const way = solid.away(x, z, this.out)
			return way.d >= margin || (way.d >= radius - 0.03 && this.faces.fits(way))
		})
	}

	// How far he could walk from a place in a direction, up to so far. Where it is tighter than he is wide he gets out of
	// it first.
	room(from: Vec, x: number, z: number, far: number) {
		const tight = Array.reduce(this.beside, 0, (most, solid) =>
			this.clearOf(solid, 0) ? most : larger(most, BODY_RADIUS - 0.02 - solid.away(from.x, from.z, this.out).d)
		)
		this.level = this.body.place.y
		for (const d of TENTHS) {
			if (d > far + 0.01) return far
			const ax = from.x + x * d
			const az = from.z + z * d
			const alt = d > CLOSE ? this.level - this.body.place.y : 0
			const floor = this.body.ground.height(ax, az, this.level)
			if (!(Math.abs(floor - this.level) < 0.5) || !this.roomy(ax, az, alt, d < 0.5 ? smaller(tight, 0.2) : 0)) {
				return d - 0.1
			}
			this.level = floor
		}
		return far
	}

	// What he remembers of where he last looked round is kept as places: the same lists are found there again.
	keep(tape: Tape) {
		const was = {askedX: this.asked.x, askedZ: this.asked.z, listedX: this.listed.x, listedZ: this.listed.z}
		const now = {seenX: this.seen.x, seenZ: this.seen.z, stale: this.stale}
		tape.keep(now, 'seenX', 'seenZ', 'stale')
		tape.keep(was, 'askedX', 'askedZ', 'listedX', 'listedZ')
		if (!tape.loads) return
		this.seen.put(now.seenX, 0, now.seenZ)
		this.stale = now.stale
		this.rebuild(was.listedX, was.listedZ, was.askedX, was.askedZ)
	}

	private rebuild(listedX: number, listedZ: number, askedX: number, askedZ: number) {
		const x = this.seen.x
		const z = this.seen.z
		const stale = this.stale
		this.gather(listedX, listedZ)
		this.near(askedX, askedZ)
		if (stale) this.gather(x, z)
	}
}
