// One knight as the brush follows them: what their feet, their blade and their blood leave behind.
import {Array, Function, Match, Number, Option, Predicate, pipe} from 'effect'

import type {Cards} from './cards.ts'
import {play} from './recipes.ts'
import type {RecipeName} from './recipes.ts'
import type {Blade, Manner} from './ribbon.ts'
import type {Ribbons} from './ribbons.ts'
import {beforeChest, bladeOf, contactOf, onSkin, sizeOf, whereCrossed} from './steel.ts'
import type {Strike} from './struck.ts'

import type {Footfall, Pose} from '#hero/pose.ts'
import type {Body, FoeView, Happening} from '#rules/body.ts'
import {clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {DODGE, HEAVY, LIGHT} from '#rules/timings.ts'
import type {Drawing} from '#stage/drawing.ts'

// A knight after a step.
export type Fighter = {
	readonly body: Body
	readonly footfalls: readonly Footfall[]
	readonly id: number
	readonly pose: Pose
}

// The enemy after a step, and its blade if it is drawn.
export type Opponent = {readonly foe: FoeView; readonly sickle: Option.Option<Blade>; readonly strike: Strike}

function facing(body: Body, up = 0) {
	return [Math.sin(body.yaw), up, Math.cos(body.yaw)] satisfies Vec3
}

// Whether the edge is on its way: a cut on the road goes by its own clock, one in a fight by the rules'.
function isCutting(fighter: Fighter) {
	const isFree = fighter.body.act.kind === 'cut'
	const isHeavy = fighter.pose.mode === 'heavy'
	if (!isFree && !isHeavy && !(fighter.body.isFighting && fighter.body.act.kind === 'light')) return false
	const windup = fighter.body.act.isFast || fighter.body.act.isHeld ? HEAVY.fastWindup : HEAVY.windup
	const edge = isHeavy ? windup + 0.28 * HEAVY.active : LIGHT.windup + 0.28 * LIGHT.active
	const age = fighter.pose.since - (isFree ? 0.15 : edge)
	return age > (isHeavy ? -0.097 : -0.076) && age < (isHeavy ? 0.112 : 0.082)
}

export class Fencer {
	private before = Option.none<Blade>()
	private bledAt = 0
	private readonly cards: Cards
	private readonly drawing: Drawing
	// The highest point of a jump or fall.
	private high = Option.none<number>()
	private isRising = false
	private landedAt = -9
	private last = Option.none<Blade>()
	private readonly owner: number
	private pool = Option.none<{readonly at: Vec3; readonly slot: number}>()
	private readonly ribbons: Ribbons
	private size = {long: 1, tall: 1}

	constructor(id: number, drawing: Drawing, cards: Cards, ribbons: Ribbons) {
		this.owner = id * 2
		this.drawing = drawing
		this.cards = cards
		this.ribbons = ribbons
	}

	// What the rules said since the step before, and what the feet did.
	arrive(dt: number, fighter: Fighter, happenings: readonly Happening[], rival: Opponent) {
		if (Option.contains(fighter.body.passage, 'lost')) {
			play(this.cards, 'lost', {
				at: [fighter.body.x, fighter.body.y + 0.5, fighter.body.z],
				power: 1,
				way: facing(fighter.body)
			})
		}
		if (Option.contains(fighter.body.passage, 'back')) this.gather(fighter.body, 1)
		if (Array.isReadonlyArrayNonEmpty(happenings)) this.size = sizeOf(fighter.pose)
		for (const happening of happenings) this.meet(happening, fighter, rival)
		for (const footfall of fighter.footfalls) this.tread(footfall, fighter)
		this.leap(dt, fighter.body)
	}

	private tread(footfall: Footfall, fighter: Fighter) {
		if (footfall.kind === 'slam') {
			// Only if his blade really reaches the floor.
			if (fighter.pose.tip[1] > footfall.at[1] + 0.13) return
			play(this.cards, 'strike', {
				at: footfall.at,
				power: 0.42 * this.size.long * footfall.power,
				way: facing(fighter.body, -0.4)
			})
			return
		}
		if (fighter.body.isFighting || footfall.kind === 'land' || fighter.body.clock - this.landedAt <= 0.2) return
		const power = this.size.tall * clamp(0.83 * footfall.power, 0.72, 1.2)
		// Planks give soot-grey dust under a boot, and splinters only under a blade.
		play(this.cards, footfall.kind, {
			at: footfall.at,
			power,
			way: facing(fighter.body),
			...(this.drawing.hand === 'harbour' && {surface: 'soot'})
		})
	}

	// Jump and landing are read from where they really are: how high they came down from decides.
	private leap(dt: number, body: Body) {
		const at = [body.x, body.y, body.z] as const
		if (!body.isFighting && body.air > 0) {
			if (Option.isNone(this.high) && body.dy > 3) {
				play(this.cards, 'jump', {at: [body.x, body.y - body.dy * dt, body.z], power: 1, way: facing(body)})
			}
			this.high = Option.some(Option.match(this.high, {onNone: () => body.y, onSome: high => Number.max(high, body.y)}))
			return
		}
		if (Option.isNone(this.high)) return
		for (const high of Option.toArray(this.high)) {
			if (!body.isFighting) play(this.cards, 'land', {at, power: high - body.y, way: facing(body)})
		}
		this.high = Option.none()
		this.landedAt = body.clock
	}

	// A blow that meets the enemy lies on the steel that hit, along the way of that very part.
	private hit(recipe: RecipeName, near: Vec3, way: Vec3, power: number, pose: Pose) {
		const touch = pipe(
			this.before,
			Option.orElse(() => this.last),
			Option.map(before => contactOf(bladeOf(pose), before, near))
		)
		play(this.cards, recipe, {
			at: Option.match(touch, {onNone: () => near, onSome: one => one.at}),
			power,
			way: pipe(
				touch,
				Option.flatMap(one => one.way),
				Option.getOrElse(() => way)
			)
		})
	}

	// The hot stroke outlasts the hit-stop.
	private heat(body: Body, manner: Manner, hold: number) {
		this.ribbons.turn(this.owner, manner, Number.max(hold, body.stop + 0.026))
	}

	private meet(happening: Happening, fighter: Fighter, rival: Opponent) {
		const foe = rival.foe
		const blade = bladeOf(fighter.pose)
		const size = this.size
		Match.value(happening).pipe(
			Match.tag('Landed', one => {
				const power = 0.72 * size.long * (one.damage < 10 ? 0.75 : 1)
				rival.strike.begin(one.isHeavy ? 'heavy' : 'hurt', one.dx, one.dz, one.isHeavy ? 0.62 : 0.36)
				this.hit(
					one.isHeavy ? 'heavy' : 'hit',
					onSkin(blade, foe),
					[one.dx, 0, one.dz],
					one.isHeavy ? power : power * 1.25,
					fighter.pose
				)
				this.heat(fighter.body, one.isHeavy ? 'loaded' : 'light', 0.1)
			}),
			Match.tag('Felled', one => {
				rival.strike.begin('fallen', one.dx, one.dz, 0.5)
				this.hit('fell', onSkin(blade, foe), [one.dx, 0, one.dz], 0.72 * size.long, fighter.pose)
				this.heat(fighter.body, 'loaded', 0.13)
			}),
			Match.tag('Blocked', one => {
				rival.strike.begin('blocked', one.dx, one.dz, 0)
				this.hit('guard', beforeChest(fighter.body, foe), [one.dx, 0, one.dz], size.long, fighter.pose)
			}),
			Match.tag('Parried', () => {
				const at = Option.match(rival.sickle, {
					onNone: () => onSkin(blade, foe),
					onSome: sickle => whereCrossed(blade, sickle)
				})
				play(this.cards, 'parry', {
					at,
					power: size.long,
					way: [foe.at[0] - fighter.body.x, 0, foe.at[2] - fighter.body.z]
				})
			}),
			Match.tag('Hurt', 'Died', one => {
				const isCrushed = Predicate.isTagged(one, 'Hurt') && one.isCrushed
				const at = [one.at[0], fighter.body.y + 1.05 * size.tall, one.at[2]] as const
				play(this.cards, 'hurt', {at, power: (isCrushed ? 1.2 : 1) * size.tall, way: [one.dx, 0, one.dz]})
			}),
			Match.tag('Dodged', one => {
				play(this.cards, 'dodge', {
					at: [fighter.body.x, fighter.body.y, fighter.body.z],
					power: size.tall,
					way: [one.dx, 0, one.dz]
				})
			}),
			Match.tag(
				'Evaded',
				'Missed',
				'Swung',
				Function.constant({
					// These are only heard.
				})
			),
			Match.exhaustive
		)
	}

	// The strokes of the blade, and those a dodge leaves where he was.
	cut(fighter: Fighter) {
		if (isCutting(fighter)) {
			const blade = bladeOf(fighter.pose)
			// Without the hilt.
			const from = [
				blade.from[0] + 0.14 * (blade.to[0] - blade.from[0]),
				blade.from[1] + 0.14 * (blade.to[1] - blade.from[1]),
				blade.from[2] + 0.14 * (blade.to[2] - blade.from[2])
			] as const
			this.ribbons.cut(this.owner, {from, to: blade.to}, 'dry')
		} else {
			this.ribbons.end(this.owner)
		}
		const isDodging =
			fighter.body.act.kind === 'dodge' && (!fighter.body.isFighting || fighter.body.act.since < DODGE.moves)
		Option.match(
			pipe(
				Option.all({low: Array.head(fighter.pose.spine), top: Array.last(fighter.pose.spine)}),
				Option.filter(() => isDodging),
				Option.map(
					ends =>
						({
							from: [ends.low[3][0], ends.low[3][1] - 0.3 * this.size.tall, ends.low[3][2]],
							to: [ends.top[3][0], ends.top[3][1] + 0.05, ends.top[3][2]]
						}) satisfies Blade
				)
			),
			{
				onNone: () => {
					this.ribbons.end(Number.increment(this.owner))
				},
				onSome: blade => {
					this.ribbons.cut(Number.increment(this.owner), blade, 'dash')
				}
			}
		)
	}

	// He falls: the ink runs out of him for as long as he lies there, and he draws it all in again.
	lie(fighter: Fighter) {
		const chest = fighter.pose.chest[3]
		const isRising = fighter.body.isFighting && fighter.body.act.kind === 'rise'
		if (isRising && !this.isRising) this.gather(fighter.body, this.size.tall)
		this.isRising = isRising
		this.before = this.last
		this.last = Option.some(bladeOf(fighter.pose))
		if (!fighter.body.isFighting || fighter.body.act.kind !== 'ko') {
			this.bledAt = 0
			return
		}
		if (fighter.body.act.since > 0.3 && fighter.body.act.since < 2.2 && fighter.body.act.since > this.bledAt) {
			this.bledAt = fighter.body.act.since + 0.14
			play(this.cards, 'bleed', {at: chest, power: this.size.tall, way: [1, 0, 0]})
		}
		if (fighter.body.act.since > 0.42 && Option.isNone(this.pool)) {
			this.spill([chest[0], fighter.body.y + 0.1, chest[2]])
		}
	}

	private pooled(at: Vec3, y: number) {
		return {
			...this.cards.card('floor', 'pool', 'floor', [at[0], y, at[2]], 0.92 * this.size.tall, 'shade'),
			flip: 1,
			near: 0.05
		}
	}

	private spill(at: Vec3) {
		const spot = this.cards.look(at).spot
		if (!spot.hasFloor) return
		const slot = this.cards.keep({...this.pooled(at, spot.y), life: 1e6, rate: 3.4, traits: ['still', 'hold']})
		this.pool = Option.some({at, slot})
	}

	private gather(body: Body, power: number) {
		const at = [body.x, body.y, body.z] as const
		play(this.cards, 'gather', {at, power, way: [1, 0, 0]})
		for (const pool of Option.toArray(this.pool)) {
			const drawn = this.pooled(pool.at, this.cards.look(at).spot.y)
			this.cards.send({...drawn, life: 0.72, rate: 5.6, traits: ['still', 'hold', 'backward']})
		}
		this.dry()
	}

	// Gone, or whole again: nothing of him stays on the floor.
	leave() {
		this.ribbons.end(this.owner)
		this.ribbons.end(Number.increment(this.owner))
		this.dry()
	}

	private dry() {
		for (const pool of Option.toArray(this.pool)) this.cards.drop(pool.slot)
		this.pool = Option.none()
	}
}
