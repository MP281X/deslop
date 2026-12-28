// What the hook would take if the thumb came down now: an enemy, or the edge nearest to the middle of the picture of a top
// that sticks out over him or lies across a gap.
import {Array, Function, MutableRef, Number, Option, Order, Result, Struct, pipe} from 'effect'

import type {Fighter} from '#rules/fighter.ts'
import {Hook, onGrid} from '#rules/hook.ts'
import type {Land} from '#rules/land.ts'
import {clamp, forRange, larger, smaller, wrap} from '#rules/math.ts'
import {REACH, edgeOf, halfOf, isSlanted} from '#rules/roofs.ts'
import type {Hold} from '#rules/roofs.ts'
import {Cut} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

// Metres behind the edge he comes down, the first there is room for.
const DEEP = [2, 0.8] as const
// Which way each edge of a top faces, along the top's own axes.
const SIDES = [
	{along: true, turn: 1},
	{along: true, turn: -1},
	{along: false, turn: 1},
	{along: false, turn: -1}
] as const
// Metres along an edge from the place nearest to the middle of the picture.
const BESIDE = [0, 1.3, -1.3, 2.6, -2.6, 3.9, -3.9] as const

// Where he looks from. Pitch is above 0 when he looks up.
export type Sighting = {
	readonly eye: Vec
	readonly pitch: number
	// Whether a point is in the picture.
	readonly shows: (at: Vec) => boolean
	readonly yaw: number
}

export type Aimed = {
	// The edge is above the picture, so the sign is on the wall below it.
	readonly below: boolean
	readonly hold: Hold
	// Where its sign sits.
	readonly sign: Vec
	readonly solid: Option.Option<Solid>
}

type Edge = {
	readonly at: Vec
	// How far from the middle of the picture.
	readonly away: number
	readonly out: Vec
	readonly side: number
	readonly solid: Solid
	// Half of the top behind it.
	readonly wide: number
}

const byAway = Order.mapInput(Number.Order, (edge: Edge) => edge.away)

// How far from the middle of the picture, sideways first.
function awayOf(from: Sighting, at: Vec) {
	const x = at.x - from.eye.x
	const z = at.z - from.eye.z
	const up = Math.atan2(at.y - from.eye.y, Math.hypot(x, z)) - from.pitch - 0.16
	return Math.abs(wrap(Math.atan2(x, z) - from.yaw)) + Math.abs(up) * 0.3
}

export class Aim {
	private readonly cut = new Cut()
	private readonly hook: Hook
	private readonly land: Land
	private readonly me: Fighter
	private readonly reach = new Vec()
	private was: Option.Option<Aimed> = Option.none()

	// Its hook is one of its own, that is only asked and never thrown.
	constructor(me: Fighter, land: Land, foe: (slot: number) => Option.Option<Fighter>) {
		this.hook = new Hook(me, land, foe)
		this.land = land
		this.me = me
	}

	look(from: Sighting) {
		this.was = this.me.dead ? Option.none() : this.find(from)
		return this.was
	}

	private get height() {
		return this.me.place.y + this.me.alt
	}

	private find(from: Sighting) {
		this.hook.gather()
		const foe = this.prey(from)
		// Whom he is locked to is always it.
		if (this.me.locked && Option.isSome(foe)) return Option.map(foe, Struct.get('aimed'))
		const most = Option.match(foe, {onNone: Function.constant(1.05), onSome: one => one.away * 0.6})
		return pipe(
			this.hook.close,
			Array.filter(solid => this.mayHold(solid)),
			Array.flatMap(solid => this.edgesOf(solid, from)),
			Array.filter(edge => edge.away < most),
			Array.sort(byAway),
			Array.findFirst(edge => this.take(edge, from)),
			Option.filter(aimed => !this.isThere(aimed)),
			Option.orElse(() => Option.map(foe, Struct.get('aimed')))
		)
	}

	// Thrown, he is there already.
	private isThere(aimed: Aimed) {
		return (
			this.me.act.name === 'fling' &&
			Math.hypot(aimed.hold.at.x - this.me.place.x, aimed.hold.at.y - this.height, aimed.hold.at.z - this.me.place.z) <
				5
		)
	}

	private prey(from: Sighting) {
		const foe: Fighter = this.me.foe
		if (foe.slot === this.me.slot || foe.ink >= 0.3) return Option.none()
		const away = awayOf(from, foe.rig.chest.at)
		if ((!this.me.locked && away >= 0.3) || !from.shows(foe.rig.chest.at)) return Option.none()
		return Option.map(this.hook.prey(foe.slot), hold => ({
			aimed: {below: false, hold, sign: hold.at, solid: Option.none()} satisfies Aimed,
			away
		}))
	}

	private mayHold(solid: Solid) {
		const up = solid.y1 - this.height
		const [wide, deep] = halfOf(solid)
		const beside = Math.hypot(
			larger(larger(solid.x0 - this.me.place.x, this.me.place.x - solid.x1), 0),
			larger(larger(solid.z0 - this.me.place.z, this.me.place.z - solid.z1), 0)
		)
		return (
			solid.stand &&
			!isSlanted(solid) &&
			Number.between(up, {maximum: REACH, minimum: -7}) &&
			// What he can step onto is no hold.
			!(up < 1.3 && up > -0.5 && beside < 2.4) &&
			smaller(wide, deep) >= 0.5
		)
	}

	// The places along each edge he looks at from outside that are worth a try.
	private edgesOf(solid: Solid, from: Sighting) {
		const [right, , front] = solid.axes
		const [wide, deep] = halfOf(solid)
		return Array.flatMap(SIDES, (which, side) => {
			const out = new Vec().scaled(which.along ? right : front, which.turn)
			const line = {half: which.along ? deep : wide, off: which.along ? wide : deep, on: which.along ? front : right}
			return this.off(solid, out) < line.off + 0.1
				? Array.empty<Edge>()
				: Array.filterMap(this.placesOn(solid, {...line, out}, from), at =>
						this.edgeAt({at, out, side, solid, wide: line.off}, from)
					)
		})
	}

	// Metres he is from the middle of it that way.
	private off(solid: Solid, way: Vec) {
		return (this.me.place.x - solid.centre.x) * way.x + (this.me.place.z - solid.centre.z) * way.z
	}

	// Around where the line of view crosses it, else around where he stands before it.
	private placesOn(
		solid: Solid,
		line: {readonly half: number; readonly off: number; readonly on: Vec; readonly out: Vec},
		from: Sighting
	) {
		const x = Math.sin(from.yaw)
		const z = Math.cos(from.yaw)
		const ex = from.eye.x - solid.centre.x
		const ez = from.eye.z - solid.centre.z
		const across = x * line.out.x + z * line.out.z
		const far = (line.off - ex * line.out.x - ez * line.out.z) / (Math.abs(across) < 1e-4 ? 1e-4 : across)
		const middle =
			far > 0 ? ex * line.on.x + ez * line.on.z + (x * line.on.x + z * line.on.z) * far : this.off(solid, line.on)
		const end = larger(0, line.half - 0.5)
		const near = clamp(middle, -end, end)
		return pipe(
			BESIDE,
			Array.map(by => clamp(middle + by, -end, end)),
			// From one corner the other is not worth a try.
			Array.filter((by, place) => place === 0 || Math.abs(by) !== end || Math.abs(near) !== end),
			Array.map(
				by =>
					new Vec(
						solid.centre.x + line.out.x * line.off + line.on.x * by,
						solid.y1,
						solid.centre.z + line.out.z * line.off + line.on.z * by
					)
			)
		)
	}

	private edgeAt(edge: Omit<Edge, 'away'>, from: Sighting) {
		const reach = this.reach.put(edge.at.x - this.me.place.x, edge.at.y - this.height, edge.at.z - this.me.place.z)
		// Before him, not between him and the lens.
		if (reach.x * Math.sin(from.yaw) + reach.z * Math.cos(from.yaw) < 0.5) return Result.failVoid
		if (Math.hypot(reach.x, reach.y - 1.45, reach.z) > REACH + 0.1) return Result.failVoid
		const away = awayOf(from, edge.at) + reach.length() * 0.008
		// What it was stays it a little longer.
		return Result.succeed<Edge>({...edge, away: this.wasThere(edge) ? away - 0.09 : away})
	}

	private wasThere(edge: Omit<Edge, 'away'>) {
		return Option.exists(
			this.was,
			was =>
				Option.exists(was.solid, solid => solid === edge.solid) &&
				Math.hypot(was.hold.at.x - edge.at.x, was.hold.at.z - edge.at.z) < 1.5
		)
	}

	private take(edge: Edge, from: Sighting) {
		const street = this.land.floor(edge.at.x + edge.out.x * 0.6, edge.at.z + edge.out.z * 0.6, edge.at.y)
		// A crate or a step is no roof.
		if (edge.at.y - street < 1.6) return Option.none()
		return pipe(
			DEEP,
			Array.findFirst(deep => {
				const by = smaller(deep, edge.wide)
				const to = new Vec(onGrid(edge.at.x - edge.out.x * by), onGrid(edge.at.y), onGrid(edge.at.z - edge.out.z * by))
				return Option.liftPredicate(edgeOf(edge.solid, edge.side, to), hold => this.hook.fits(hold))
			}),
			Option.flatMap(hold => {
				const solid = Option.some(edge.solid)
				if (from.shows(edge.at)) {
					return Option.some<Aimed>({below: false, hold, sign: hold.at, solid})
				}
				return Option.map(this.under(edge, street, from), height => ({
					below: true,
					hold,
					sign: new Vec(hold.at.x, height, hold.at.z),
					solid
				}))
			})
		)
	}

	// An edge above the picture shows on its wall, as high as the picture goes and nothing hides it from the lens.
	private under(edge: Edge, street: number, from: Sighting) {
		const spot = new Vec(edge.at.x + edge.out.x * 0.05, edge.at.y, edge.at.z + edge.out.z * 0.05)
		const foot = larger(street + 1.2, from.eye.y - 9)
		const high = MutableRef.make(spot.y)
		while (spot.y > foot && !from.shows(spot)) {
			high.current = spot.y
			spot.y -= 0.5
		}
		if (spot.y <= foot) return Option.none<number>()
		const low = MutableRef.make(spot.y)
		forRange(0, 7, () => {
			spot.y = (low.current + high.current) / 2
			if (from.shows(spot)) low.current = spot.y
			else high.current = spot.y
		})
		// How far inside the picture's top it sits, by distance.
		spot.y = low.current - Math.hypot(spot.x - from.eye.x, spot.z - from.eye.z) * 0.07
		const before = new Vec(spot.x + edge.out.x * 0.4, spot.y, spot.z + edge.out.z * 0.4)
		return spot.y < foot ||
			!from.shows(spot) ||
			Array.some(this.hook.close, solid => this.cut.through(solid, from.eye, before))
			? Option.none<number>()
			: Option.some(spot.y)
	}
}
