// The edge a full charge sends along the ground. Its clock and the slots already struck
// belong to the fight, not to the picture: rewinding cannot hit somebody twice.
import {Array, MutableRef} from 'effect'

import {Act} from './act.ts'
import type {Blow} from './blow.ts'
import type {Chronicle} from './events.ts'
import {exactCos, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Land} from './land.ts'
import {clamp, ease, lerp, smaller} from './math.ts'
import type {Dice} from './mind.ts'
import {HERO_MOTIONS} from './motions.ts'
import {Slots} from './slots.ts'
import {Cut, Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'

const START = 1.2
const REACH = 9
const STEP = 0.35
export const WAVE_SPEED = 30
const GAP = new Way()
const CUT = new Cut()

function distance(hero: Fighter, land: Land, along: Vec) {
	const base: Vec = hero.place
	const walls = land.near(base.x + along.x * 5, base.z + along.z * 5, 6)
	const y = MutableRef.make(base.y)
	const step = MutableRef.make(0.1)
	while (step.current <= START + REACH + 0.01) {
		const d: number = step.current
		step.current += 0.1
		const x = base.x + along.x * d
		const z = base.z + along.z * d
		const h = hero.ground.height(x, z, y.current)
		if (Math.abs(h - y.current) > STEP) return d - 0.1 - START
		y.current = h
		for (const wall of walls) {
			if (!wall.prop && wall.y1 > h + STEP && wall.y0 < h + 0.3 && wall.gap(x, h + 0.3, z, GAP).d < 0.03) {
				return d - 0.1 - START
			}
		}
	}
	return REACH
}

export class Crescent {
	private readonly start = new Vec()
	private readonly along = new Vec()
	private readonly met = new Slots()
	private readonly point = new Vec()
	private age = -1
	private end = 0
	private yaw = 0
	private seed = 0
	private readonly dice: Dice
	constructor(dice: Dice) {
		this.dice = dice
	}

	private sent(hero: Fighter, chronicle: Chronicle) {
		const event = chronicle.say('wave', hero, {along: this.along, at: this.start, move: 'wave'})
		event.t -= this.age * 1000
		event.end = this.end
		event.seed = this.seed
		event.yaw = this.yaw
	}

	step(hero: Fighter, foes: readonly Fighter[], land: Land, chronicle: Chronicle, blow: Blow) {
		const act: Act = hero.act
		if (act.name === 'heavy' && act.level > 0.97 && !act.boom && act.t >= 0.455) {
			act.quakes()
			this.yaw = hero.yaw
			this.along.put(exactSin(this.yaw), 0, exactCos(this.yaw))
			this.end = distance(hero, land, this.along)
			if (this.end <= 0) return
			this.met.clear()
			for (const foe of foes) if (act.hasMet(foe.slot)) this.met.add(foe.slot)
			this.start.sum(hero.place, this.along, START)
			this.age = 0
			this.seed = Math.floor(this.dice.roll() * 1000)
			this.sent(hero, chronicle)
			return
		}
		if (this.age < 0) return
		const from = this.age * WAVE_SPEED
		const to = smaller(this.end, from + (1 / HZ) * WAVE_SPEED)
		this.age += 1 / HZ
		const width = lerp(1.7, 1.3, to / REACH) * ease((this.age + 0.05) / 0.1)
		Array.forEach(foes, foe => {
			if (act.level > 0.97 && act.hasMet(foe.slot)) this.met.add(foe.slot)
			if (
				foe.dead ||
				!foe.firm ||
				foe.act.soars ||
				foe.isEdgeTo(hero) ||
				foe.away ||
				this.met.has(foe.slot) ||
				foe.alt > 0.36 ||
				Math.abs(foe.place.y - this.start.y) > 4
			) {
				return
			}
			if (!this.crosses(foe, width, from, to)) return
			this.met.add(foe.slot)
			const a = new Vec(this.start.x, this.start.y + 0.3, this.start.z)
			const b = new Vec(foe.place.x, foe.place.y + 0.3, foe.place.z)
			if (
				Array.some(
					land.near(this.start.x + this.along.x * to * 0.5, this.start.z + this.along.z * to * 0.5, to * 0.5 + 2),
					wall => !wall.prop && CUT.through(wall, a, b)
				)
			) {
				return
			}
			const share = lerp(0.4, 0.2, to / REACH)
			const hit = chronicle.say('wavehit', hero, {
				along: this.along,
				at: this.point.put(b.x, b.y - 0.05, b.z),
				move: 'wave',
				power: share
			})
			hit.target = foe.slot
			hit.seed = this.seed
			const result = blow.land(
				hero,
				foe,
				{edge: this.along, part: 4, share: 1, where: b},
				new Act('wave', {
					...HERO_MOTIONS.heavy,
					harm: HERO_MOTIONS.heavy.harm * 1.5 * share,
					power: 2.8,
					side: 0,
					stop: 0.05,
					up: 0,
					wear: HERO_MOTIONS.heavy.wear * 1.6 * share
				})
			)
			if (result.n === 'wavebreak') {
				this.end = to
				this.sent(hero, chronicle)
				result.seed = this.seed
				result.power = share
			}
		})
		if (to >= this.end) this.age = -1
	}

	private crosses(foe: Fighter, width: number, from: number, to: number) {
		if (this.swept(foe.place, width, from, to)) return true
		for (const leg of foe.rig.legs) {
			if (
				this.swept(leg.foot.at, width, from, to) ||
				this.swept(this.point.between(leg.foot.at, leg.shin.at, 0.4), width, from, to)
			) {
				return true
			}
		}
		return false
	}

	private swept(point: Vec, width: number, from: number, to: number) {
		const x = point.x - this.start.x
		const z = point.z - this.start.z
		const side = x * this.along.z - z * this.along.x
		if (Math.abs(side) > width + 0.06) return false
		const ahead = x * this.along.x + z * this.along.z
		const bend = 1.2 * clamp(side / width, -1, 1) ** 2
		return ahead > from - bend - 0.06 && ahead <= to - bend + 0.06
	}

	keep(tape: Tape) {
		this.age = tape.num(this.age)
		this.end = tape.num(this.end)
		this.yaw = tape.num(this.yaw)
		this.seed = tape.num(this.seed)
		tape.vec(this.start)
		tape.vec(this.along)
		this.met.keep(tape)
	}
}
