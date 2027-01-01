import {Array, HashSet, Number, Option, Predicate, Schema} from 'effect'

import type {Chronicle} from './events.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Land} from './land.ts'
import {isFiniteNumber} from './math.ts'
import type {Flat, Spot} from './math.ts'
import {Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {locationOf} from './stock.ts'
import type {Stock} from './stock.ts'
import {structureOf} from './structures.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'
import {LAMP_DROP, FALL, TRACE, Wreckage} from './wreckage.ts'
import type {Scar} from './wreckage.ts'

const Stroke = Schema.Literals(['gouge', 'impact', 'skid'])
const RESPONSE = {
	clay: {burn: 0, damage: 4, force: 2},
	cloth: {burn: 4, damage: 0, force: 2},
	iron: {burn: 0, damage: 0, force: Infinity},
	plant: {burn: 0, damage: 7, force: 4.7},
	rope: {burn: 1, damage: 0, force: 2},
	stone: {burn: 0, damage: 0, force: Infinity},
	wood: {burn: 3, damage: 7, force: 4.5}
} as const
export type Company = readonly {readonly fighter: Fighter}[]

function harm(who: Fighter, amount: number) {
	if (who.dead || who.immune > 0 || amount === 0) return
	who.spend(amount)
	if (who.hp <= 0) {
		who.suffer({as: Option.some('fall'), dir: new Vec(0, -1, 0), height: 0.8, power: 2, side: 0, up: 0, wear: 0})
	}
}

function broken(
	at: Spot,
	material: Scar['material'],
	tick: number,
	flight: {readonly angle: number; readonly ground: number; readonly length: number}
) {
	const x = Math.fround(at.x)
	const y = Math.fround(at.y)
	const z = Math.fround(at.z)
	return {
		angle: Math.fround(flight.angle),
		changed: tick,
		fire: 0,
		ground: Math.fround(flight.ground),
		key: locationOf(x, y, z, flight.length),
		length: Math.fround(flight.length),
		material,
		out: 0,
		tick,
		x,
		y,
		z
	} satisfies Scar
}

function fall(one: Scar, company: Company) {
	const dx = exactSin(one.angle)
	const dz = exactCos(one.angle)
	for (const seat of company) {
		const x = seat.fighter.place.x - one.x
		const z = seat.fighter.place.z - one.z
		const along = x * dx + z * dz
		if (
			along >= -0.2 &&
			along < one.length + 0.3 &&
			Math.abs(z * dx - x * dz) < 0.7 &&
			Math.abs(seat.fighter.place.y + seat.fighter.alt - one.ground) < 1.45
		) {
			harm(seat.fighter, 18)
		}
	}
}

export class Breakage extends Wreckage {
	private readonly land: Land
	private readonly normal = new Way()
	constructor(land: Land) {
		super()
		this.land = land
	}
	readonly stands = (solid: Solid) => Predicate.isUndefined(solid.stock) || !HashSet.has(this.removed, solid.stock.key)

	around(at: Flat, r: number) {
		// Only the authored shore has solids outside the generated country.
		const world = Option.getOrUndefined(this.land.country)
		if (Predicate.isUndefined(world) || Number.max(Math.abs(at.x), Math.abs(at.z)) < 26 + r) {
			return this.land.near(at.x, at.z, r)
		}
		return world.near(at.x, at.z, r)
	}
	hit(wall: Solid, who: Fighter, clock: Chronicle, impact: {readonly angle?: number; readonly force?: number} = {}) {
		if (
			Predicate.isUndefined(wall.stock) ||
			(impact.force ?? who.act.def.power) < RESPONSE[wall.stock.material].force
		) {
			return false
		}
		if (!this.stands(wall)) return true
		this.split(wall.stock, impact.angle ?? who.yaw)
		const event = clock.say('shatter', who, {at: new Vec(wall.stock.x, wall.stock.y + 0.45, wall.stock.z), power: 1})
		event.material = wall.stock.material
		return true
	}
	// A standing wall sheds chips at the blade, never a hole in a house or a bridge.
	chip(wall: Solid, at: Vec, angle: number) {
		const material = structureOf(wall).material
		if (material !== 'stone' && material !== 'wood') return
		const ground = wall.stock?.y ?? this.land.floor(at.x - 0.23 * exactSin(angle), at.z - 0.23 * exactCos(angle), at.y)
		if (!isFiniteNumber(ground)) return
		const one = broken(at, material, this.tick, {angle: angle + Math.PI, ground, length: TRACE.chip})
		if (
			Array.some(
				this.nearby(at.x, at.z),
				s => s.length >= TRACE.chip && (s.x - at.x) ** 2 + (s.z - at.z) ** 2 + (s.y - at.y) ** 2 < 0.8
			)
		) {
			return
		}
		this.remember(one)
	}
	// Drag, fall and edge each leave one stroke per patch of dry ground.
	// Use the struck surface, not the climate of the field or the attacker's feet.
	trace(kind: typeof Stroke.Type, at: Spot, angle: number, land: Land) {
		const length = TRACE[kind]
		if (
			Array.some(
				this.nearby(at.x, at.z),
				s => s.length === length && (s.x - at.x) ** 2 + (s.z - at.z) ** 2 + (s.y - at.y) ** 2 < 1
			)
		) {
			return
		}
		const ground = land.floor(at.x, at.z, at.y)
		if (!isFiniteNumber(ground) || at.y - ground > 0.055 || ground - at.y > 0.32 || ground < land.water(at.x, at.z)) {
			return
		}
		const material = land.surface(at.x, at.z, ground)
		this.remember(broken({x: at.x, y: ground, z: at.z}, material, this.tick, {angle, ground, length}))
	}
	private split(stock: Stock, angle: number) {
		const floor = (
			Option.getOrUndefined(this.land.country)?.surfaces(
				this.land,
				wall => wall.stock?.key !== stock.key && this.stands(wall)
			) ?? this.land
		).floor(stock.x, stock.z, stock.y)
		const ground = isFiniteNumber(floor) ? floor : stock.y
		const one = broken(stock, stock.material, this.tick, {angle, ground, length: stock.canopy ? -1 : stock.length})
		this.remember(one)
		if (stock.canopy) this.drop(stock, one)
		return one
	}
	private drop(stock: Stock, from: Scar) {
		Array.forEach(this.around(stock, 1.8), wall => {
			if (
				wall.stock?.hanging !== true ||
				Math.abs(wall.stock.y - stock.y - 1.15) > 0.4 ||
				(wall.stock.x - stock.x) ** 2 + (wall.stock.z - stock.z) ** 2 > 1.85
			) {
				return
			}
			const old = this.find(wall.stock)
			if (Predicate.isUndefined(old)) this.split(wall.stock, from.angle)
			else this.remember({...old, changed: this.tick, ground: from.ground})
		})
	}
	// Meet a thrown body before the movement solver has taken its velocity away.
	crash(who: Fighter, clock: Chronicle) {
		if (
			who.dead ||
			!(who.act.hurled || who.act.name === 'hurt' || who.act.name === 'broken' || who.act.name === 'fall')
		) {
			return
		}
		const x = who.velocity.x
		const z = who.velocity.z
		const speed = exactHypot(x, z)
		if (speed < 3) return
		Array.some(who.contact.close, wall => {
			if (
				Predicate.isUndefined(wall.stock) ||
				!this.stands(wall) ||
				wall.y0 > who.place.y + who.alt + 1.6 ||
				wall.y1 < who.place.y + who.alt + 0.25
			) {
				return false
			}
			const gap = wall.away(who.place.x, who.place.z, this.normal)
			if (gap.d > 0.44 + speed / HZ || x * gap.x + z * gap.z > -0.25 * speed) return false
			if (!this.hit(wall, who, clock, {angle: exactAtan2(x, z), force: speed * 1.6})) return false
			harm(who, RESPONSE[wall.stock.material].damage)
			who.velocity.scale(0.84)
			return true
		})
	}
	private ignite(one: Scar, seconds: number) {
		if (one.fire === 0 && this.land.water(one.x, one.z) <= one.ground) {
			this.remember({...one, changed: this.tick, fire: this.tick, out: this.tick + seconds * HZ})
		}
	}
	private spread(one: Scar) {
		Array.forEach(this.around(one, 2.4), wall => {
			if (Predicate.isUndefined(wall.stock) || Math.abs(wall.stock.y - one.ground) > 1.65 || wall.stock.lantern) return
			const life = wall.stock.oil ? 6 : RESPONSE[wall.stock.material].burn
			if (life > 0 && wall.away(one.x, one.z, this.normal).d <= 2.05) {
				this.ignite(this.find(wall.stock) ?? this.split(wall.stock, one.angle), life)
			}
		})
	}
	private advance(one: Scar, rain: number, company: Company) {
		const tick = this.tick
		const age = tick - one.tick
		if (age === FALL && one.length >= 0.1) fall(one, company)
		if (one.material === 'rope' && age === LAMP_DROP && rain < 0.22) this.ignite(one, 4)
		if (one.out > tick && rain >= 0.22) this.remember({...one, changed: this.tick, out: tick})
		else if (one.out > tick && tick === one.fire + 32) this.spread(one)
	}
	step(tick: number, company: Company, rain: number) {
		this.tick = tick
		if (Array.isReadonlyArrayEmpty(this.active)) return
		this.prune()
		for (const one of this.active) this.advance(one, rain, company)
		// Standing in overlapping flames costs one burn, not one per fragment.
		if (tick % 48 !== 0 || rain >= 0.22) return
		for (const seat of company) {
			const at = seat.fighter.place
			if (
				Array.some(
					this.active,
					s =>
						s.out > tick &&
						(s.x - at.x) ** 2 + (s.z - at.z) ** 2 < 1.6 &&
						Math.abs(s.ground - at.y - seat.fighter.alt) < 1.25
				)
			) {
				harm(seat.fighter, 3)
			}
		}
	}
}
