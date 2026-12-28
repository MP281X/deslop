// Ink that lies in the world: over a piece of ground with a torn rim, or drawn back to a wound as it dries. Which blocks
// are paint, which are ink, and which lie across the rim is told once a picture, so only those pay for both.
import {Option, Struct, pipe} from 'effect'

import type {CutSides} from './cut-sides.ts'

import {clamp, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Metres to which the ink is laid straight; farther out it runs to the end of the world.
const STRAIGHT = 20
// Metres that ink on the ground and its rim may go before it is told anew what lies on which side.
const SLACK = 0.5
// What of it is left for the eye, whose way swells the rim.
const GOES = 0.4

export const Side = {Across: 1, Ink: 2, Paint: 0} as const

// Metres. Wash is how far colour soaks back over the rim; under 0 the ink stays only where the ebb lies too.
export type Zone = {readonly radius: number; readonly wash: number; readonly x: number; readonly z: number}

export type Ebb = {readonly radius: number; readonly x: number; readonly y: number; readonly z: number}

export type Lying = {
	// A cut that is open just now.
	readonly cut: Option.Option<CutSides>
	readonly ebb: Option.Option<Ebb>
	readonly zone: Option.Option<Zone>
}

type Ring = {readonly inner: number; readonly outer: number; readonly x: number; readonly y: number; readonly z: number}

// The shader draws it like that; here it is only how far that can reach.
function reachOf(radius: number) {
	if (radius <= STRAIGHT) return radius
	return radius < 33.9 ? STRAIGHT - 24 * Math.log(1 - (radius - STRAIGHT) / 14) : 1e9
}

// Slack: metres more on both sides, and the ball's own size.
function sideOf(far: number, slack: number, ring: Ring) {
	if (far > (ring.outer + slack) ** 2) return Side.Paint
	const inner = ring.inner - slack
	return inner > 0 && far < inner * inner ? Side.Ink : Side.Across
}

// The lip looks the same from everywhere, so far off it is wide.
function lipOf(far: number) {
	return 0.7 * clamp(far / 7, 0.35, 14)
}

export function lyingOf(zone: Option.Option<Zone>, ebb: Option.Option<Ebb>, cut: Option.Option<CutSides>) {
	const lying = {
		cut,
		ebb: Option.filter(ebb, one => one.radius > 0),
		// A copy: he who lays it moves it.
		zone: pipe(
			zone,
			Option.filter(one => one.radius > 0),
			Option.map(one => ({...one}))
		)
	} satisfies Lying
	return Option.isSome(cut) || Option.isSome(lying.ebb) || Option.isSome(lying.zone)
		? Option.some(lying)
		: Option.none()
}

// The ground alone: a cut and an ebb run too fast.
function groundOf(lying: Option.Option<Lying>) {
	return pipe(
		lying,
		Option.filter(one => Option.isNone(one.cut) && Option.isNone(one.ebb)),
		Option.flatMap(Struct.get('zone'))
	)
}

// What was last told apart, and whether that still holds.
export class Told {
	private last = Option.none<Lying>()

	holds(now: Option.Option<Lying>) {
		if (Option.isNone(this.last) && Option.isNone(now)) return true
		return pipe(
			groundOf(this.last),
			Option.zipWith(
				groundOf(now),
				(a, b) => Math.hypot(a.x - b.x, a.z - b.z) + Math.abs(a.radius - b.radius) + 1.5 * Math.abs(a.wash - b.wash)
			),
			Option.exists(far => far < GOES)
		)
	}

	keep(now: Option.Option<Lying>, options: {readonly fresh: boolean}) {
		if (options.fresh) this.last = now
	}
}

// Tells of a ball in a piece of the world with that origin on which side it lies.
export function sidesOf(lying: Lying, eye: Vec3, origin: Vec3) {
	const zone = Option.map(lying.zone, ground => {
		// No noise moves the rim farther than that.
		const play = smaller(1.4, 0.05 + 0.28 * ground.radius) * 1.1 + SLACK
		return {
			inner: ground.radius - play,
			outer: ground.radius + play + 1.5 * larger(0, ground.wash),
			x: ground.x - origin[0],
			y: 0,
			z: ground.z - origin[2]
		} satisfies Ring
	})
	const ebb = Option.map(lying.ebb, wound => {
		const play =
			1.5 * smaller(0.05 + 0.46 * wound.radius, 0.55 + 0.12 * smaller(wound.radius, 9)) +
			lipOf(Math.hypot(wound.x - eye[0], wound.z - eye[2]) + smaller(wound.radius, 34) + 4)
		return {
			inner: reachOf(larger(0, wound.radius - play)),
			outer: reachOf(wound.radius + play + 1.5 * (0.35 + 0.42 * smaller(wound.radius, 14))),
			x: wound.x - origin[0],
			y: wound.y - origin[1],
			z: wound.z - origin[2]
		} satisfies Ring
	})
	const both = Option.exists(lying.zone, value => value.wash < 0)
	return (x: number, y: number, z: number, radius: number) => {
		const ground = Option.match(zone, {
			onNone: () => Side.Paint,
			onSome: ring => {
				const lip = lipOf(Math.hypot(x + origin[0] - eye[0], y + origin[1] - eye[1], z + origin[2] - eye[2]) + radius)
				return sideOf((x - ring.x) ** 2 + (z - ring.z) ** 2, radius + lip, ring)
			}
		})
		const wound = Option.match(ebb, {
			onNone: () => Side.Paint,
			onSome: ring => sideOf((x - ring.x) ** 2 + (y - ring.y) ** 2 + (z - ring.z) ** 2, radius, ring)
		})
		const lies = both ? smaller(ground, wound) : larger(ground, wound)
		if (lies === Side.Ink) return lies
		return Option.match(lying.cut, {
			onNone: () => lies,
			onSome: cut => {
				const torn = cut.side(x + origin[0], y + origin[1], z + origin[2], radius)
				return torn === Side.Across ? torn : larger(lies, torn)
			}
		})
	}
}
