import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Option, Predicate, Tuple} from 'effect'

import type {Body} from './body.ts'
import {doorman, IRON} from './doorman.ts'
import {answerFoe, cutFoe, Deed, isCutting, viewOf, newFoe, secondsOf, signOf, wayTo} from './foe.ts'
import type {Foe} from './foe.ts'
import {Hero} from './hero.ts'
import {submerged} from './ink.ts'
import {forRange, nextDice, shown} from './math.ts'
import {toWorld} from './place.ts'
import {GATE, WHOLE, cracked, cooling, isHole, FUSE, RETURN} from './threshold.ts'
import {Timeline} from './timeline.ts'
import {ATTACKS, DT, HZ, ticksIn} from './timings.ts'

import {foundry} from '#places/foundry.ts'

const BACK = 240
const STILL = {aim: 0, tilt: 0, turn: 0, u: 0, v: 0}
const NO_WAY = Option.none<readonly [number, number]>()
const PLACE = foundry(7)

// Players made of rules, who say whether a fight is one: a reader who watches the signs, and a masher who does not.
class Reader {
	private answersAt = 0
	private blow = 0
	private dice: number
	private opened = 0

	constructor(seed: number) {
		this.dice = seed
	}

	private roll() {
		this.dice = nextDice(this.dice)
		return shown(this.dice)
	}

	play(hero: Hero, timeline: Timeline) {
		const foe: Foe = timeline.foe
		const at = hero.isFighting ? hero.duelist : hero.walker
		const way = wayTo(at, foe)
		this.answer(hero, foe, way)
		if (foe.action === 'open') {
			const left = (foe.lasts - foe.age) * DT
			const isFirst = this.opened !== foe.blow
			if (
				way.far < 3 &&
				(isFirst || (foe.opened === 'parry' && secondsOf(foe) > 0.36 && left > 0.24 && !hero.isBusy))
			) {
				this.opened = foe.blow
				hero.order({isDown: true, name: 'heavy', way: NO_WAY}, foe)
			}
			return way.far > 1.7 ? {...STILL, u: way.x, v: way.z} : STILL
		}
		if (way.far > 2.1) return {...STILL, u: way.x, v: way.z}
		return way.far < 1.65 ? {...STILL, u: way.x * -0.6, v: way.z * -0.6} : STILL
	}

	private answer(hero: Hero, foe: Foe, way: ReturnType<typeof wayTo>) {
		const sign = signOf(foe)
		if (Option.isSome(sign) && this.blow !== foe.blow) {
			this.blow = foe.blow
			this.answersAt = ATTACKS[foe.attack].warn - 0.065 + (this.roll() - this.roll()) * 0.065
		}
		if (
			Option.isSome(sign) &&
			this.answersAt > 0 &&
			secondsOf(foe) >= this.answersAt &&
			(foe.target === hero.duelist.id || way.far < 3)
		) {
			this.answersAt = 0
			const side = [-way.z * 0.85 - way.x * 0.35, way.x * 0.85 - way.z * 0.35] as const
			if (Option.contains(sign, 'white')) {
				hero.order({isDown: true, name: 'deflect', way: NO_WAY}, foe)
				hero.order({isDown: false, name: 'deflect', way: NO_WAY}, foe)
			} else {
				hero.order({isDown: true, name: 'dodge', way: Option.some(side)}, foe)
			}
		}
	}
}

class Masher {
	private dice: number
	private waits = 0

	constructor(seed: number) {
		this.dice = seed
	}

	play(hero: Hero, timeline: Timeline) {
		const way = wayTo(hero.isFighting ? hero.duelist : hero.walker, timeline.foe)
		this.waits = Number.decrement(this.waits)
		if (this.waits <= 0) {
			this.dice = nextDice(this.dice)
			this.waits = 11 + 17 * shown(this.dice)
			hero.order({isDown: true, name: 'cut', way: NO_WAY}, timeline.foe)
		}
		return way.far > 1.5 ? {...STILL, u: way.x, v: way.z} : STILL
	}
}

// A whole fight between players made of rules, on one machine.
class Bout {
	falls = 0
	seconds = 0
	targets: readonly number[] = []
	readonly timeline: Timeline

	constructor(bots: readonly (Masher | Reader)[], foe: Foe = newFoe(PLACE, 7)) {
		const place = PLACE
		const timeline = new Timeline(place, foe, 0, BACK)

		const players = Array.map(bots, (bot, index) => {
			const turn = (index / bots.length) * Math.PI * 2
			const at =
				foe.kind === 'doorman'
					? ([GATE.x + 2.45 * Math.cos(turn), GATE.y, GATE.z + 2.45 * Math.sin(turn)] as const)
					: toWorld(place.site, 1 + 2.4 * Math.cos(turn), 0.8 + 1.3 * Math.sin(turn))
			const hero = new Hero(place, Number.increment(index))
			hero.warp([at[0], at[1] + 0.1, at[2], 0, 0])
			return {bot, hero}
		})
		this.timeline = timeline
		forRange(1, 90 * HZ, tick => {
			if (this.isWon) return
			timeline.advance(tick)
			const view = viewOf(timeline.foe)

			for (const player of players) {
				player.hero.step(player.bot.play(player.hero, timeline), timeline)
				if (player.hero.isFighting) {
					// Feed explicit contact points, independent of the renderer.
					const body: Body = player.hero.body
					const way = wayTo(body, timeline.foe)
					const hand = Tuple.make(body.x, Number.increment(body.y), body.z)
					const tip = Tuple.make(body.x + 2 * way.x, Number.increment(body.y), body.z + 2 * way.z)
					const edge =
						isCutting(timeline.foe) && way.far < 3
							? [Tuple.make(body.x + 0.36 * way.x, Number.increment(body.y), body.z + 0.36 * way.z)]
							: []
					player.hero.duelist.resolve(timeline, {chest: hand, hand, head: hand, pelvis: hand, tip}, edge, view.at)
				}
				timeline.trace({
					id: player.hero.duelist.id,
					isEngaged: player.hero.isFighting,
					isStanding: player.hero.duelist.isStanding,
					isWhiffing: player.hero.duelist.isWhiffing,
					tick,
					x: player.hero.body.x,
					z: player.hero.body.z
				})
				this.falls += Array.countBy(
					player.hero.take().deeds,
					deed => Predicate.isTagged(deed, 'Answered') && deed.how === 'fall'
				)
			}
			if (!Array.contains(this.targets, timeline.foe.target)) this.targets = [...this.targets, timeline.foe.target]
			this.seconds = tick * DT
		})
	}

	get isWon() {
		return this.timeline.foe.action === 'fallen'
	}
}

function crowd(size: number) {
	return Array.makeBy(size, index => new Reader(31 + index * 7))
}

describe('a fight', () => {
	it('is won by whoever reads the signs', () => {
		assert.isTrue(new Bout(crowd(1)).isWon)
	})

	it('lasts for one and for eight, and the enemy goes for several of them', () => {
		const alone = new Bout(crowd(1))
		const many = new Bout(crowd(8))
		assert.isTrue(many.isWon)
		assert.isAbove(alone.seconds, 3)
		assert.isAbove(many.seconds, alone.seconds)
		assert.isBelow(many.seconds, 90)
		assert.isAbove(many.targets.length, 2)
	})

	it('is lost by whoever only strikes', () => {
		const bout = new Bout([new Masher(5)])
		assert.isAbove(bout.falls, 0)
	})
})

describe('the Doorman', () => {
	it('can be beaten alone and together, but never by striking his guard', () => {
		for (const size of [1, 8]) {
			const bout = new Bout(crowd(size), doorman(7))
			assert.isTrue(bout.isWon)
			assert.isAbove(bout.timeline.foe.second, 0)
		}
		const closed = new Bout([new Masher(5)], doorman(7))
		assert.strictEqual(closed.timeline.foe.hp, IRON)
		assert.isAbove(closed.falls, 0)
	})

	it('keeps damage while the party climbs back and the broken slabs cool', () => {
		const split = cracked(WHOLE, {x: 0, z: 2.4})
		const floor = cracked(split, {x: 0, z: 2.4})
		const line = new Timeline(PLACE, {...doorman(7), floor, hp: 101, second: 1}, 0, BACK)
		line.advance(RETURN + HZ)
		assert.strictEqual(line.foe.hp, 101)
		assert.strictEqual(line.foe.second, 1)
		assert.deepStrictEqual(line.foe.floor, WHOLE)
	})

	it('splits, gives warning and falls, then comes back', () => {
		const target = {x: GATE.x, z: GATE.z + 2.4}
		const split = cracked(WHOLE, target)
		assert.isFalse(isHole(split, target.x, target.z))
		const floor = Array.reduce(Array.range(1, RETURN), cracked(split, target), (slabs, tick) => {
			assert.strictEqual(isHole(slabs, target.x, target.z), tick > FUSE)
			return cooling(slabs)
		})
		assert.deepStrictEqual(floor, WHOLE)
	})
})

// Until the enemy's blade is at somebody who stands before it.
function struck(ids: readonly number[]) {
	const at = toWorld(PLACE.site, 1.2, 0.8)
	const timeline = new Timeline(PLACE, newFoe(PLACE, 7), 0, BACK)
	forRange(1, 10 * HZ, tick => {
		if (isCutting(timeline.foe)) return
		if (tick % 5 === 1) {
			for (const id of ids) {
				timeline.trace({id, isEngaged: true, isStanding: true, isWhiffing: false, tick, x: at[0], z: at[2]})
			}
		}
		timeline.advance(tick)
	})
	assert.isTrue(isCutting(timeline.foe))
	return timeline
}

describe('what the server hears late', () => {
	it('counts at the moment it was done', () => {
		const timeline = struck([1])
		const tick: number = timeline.tick
		const parry = Deed.cases.Answered.make({
			bearing: 0,
			blow: timeline.foe.blow,
			by: 1,
			how: 'parry',
			n: 1,
			tick,
			x: 0,
			z: 0
		})
		timeline.advance(tick + ticksIn(0.2))
		assert.strictEqual(timeline.foe.action, 'attack')
		timeline.hearLate(parry)
		timeline.advance(tick + ticksIn(0.2))
		assert.strictEqual(timeline.foe.action, 'open')
		assert.strictEqual(timeline.foe.opened, 'parry')
	})

	it('never takes back a blow the others already see', () => {
		const timeline = struck([1, 2])
		const blow: number = timeline.foe.blow
		const before = Deed.cases.Cut.make({
			bearing: 0,
			by: 2,
			isHeavy: true,
			isLoaded: true,
			n: 1,
			tick: timeline.tick - ticksIn(1.4),
			x: 0,
			z: 0
		})
		assert.strictEqual(timeline.hearLate(before).tick, timeline.tick)
		timeline.advance(timeline.tick)
		assert.strictEqual(timeline.foe.blow, blow)
		assert.strictEqual(Option.getOrThrow(timeline.outcome(before)).result, 'blocked')
	})

	it('counts once, however often it is told', () => {
		const timeline = struck([1])
		const before: number = timeline.foe.hp
		timeline.hear(
			Deed.cases.Answered.make({
				bearing: 0,
				blow: timeline.foe.blow,
				by: 1,
				how: 'parry',
				n: 1,
				tick: timeline.tick,
				x: 0,
				z: 0
			})
		)
		const cut = Deed.cases.Cut.make({
			bearing: 0,
			by: 1,
			isHeavy: true,
			isLoaded: false,
			n: 2,
			tick: timeline.tick,
			x: 0,
			z: 0
		})
		timeline.hear(cut)
		timeline.advance(timeline.tick)
		const hp: number = timeline.foe.hp
		timeline.hear(cut)
		timeline.advance(timeline.tick)
		assert.isBelow(hp, before - 12)
		assert.strictEqual(timeline.foe.hp, hp)
	})
})

it('lets go of whoever was not heard of for a second', () => {
	const timeline = struck([1])
	timeline.advance(timeline.tick + 2 * HZ)
	assert.strictEqual(timeline.crowd(timeline.tick), 0)
	assert.notStrictEqual(timeline.foe.action, 'attack')
})

describe('the Collector', () => {
	it('needs a second blade coming from a different side to break a Pin', () => {
		const foe = struck([1, 2]).foe
		const bind = Deed.cases.Answered.make({bearing: 0, blow: foe.blow, by: 1, how: 'pin', n: 1, tick: 1, x: 5, z: -40})
		const held = answerFoe(foe, bind, 2)
		const cut = Deed.cases.Cut.make({bearing: 0, by: 2, isHeavy: false, isLoaded: false, n: 2, tick: 2, x: 5, z: -40})
		assert.strictEqual(cutFoe(held, cut, 2).result, 'blocked')
		assert.strictEqual(cutFoe(held, {...cut, bearing: 1, by: 1}, 2).result, 'blocked')
		const broken = cutFoe(held, {...cut, bearing: 1}, 2)
		assert.strictEqual(broken.foe.sequence, 0)
		assert.isBelow(broken.foe.hp, foe.hp)
	})

	it('keeps eight cuts and closes each after 2.6 seconds of ink', () => {
		const line = new Timeline(PLACE, {...newFoe(PLACE, 7), hp: 140, ink: 510}, 0, BACK)
		forRange(1, 11, tick => {
			line.advance(tick)
			line.hear(Deed.cases.Painted.make({bearing: 0, by: 1, n: tick, tick, x: 5, yaw: 0, z: -42}))
			line.advance(tick)
		})
		assert.lengthOf(line.foe.scars, 8)
		line.advance(line.tick + ticksIn(0.25))
		assert.isFalse(submerged(line.foe, 5, -40.1))
		assert.isTrue(submerged(line.foe, 5, -43.9))
		line.advance(line.tick + ticksIn(2.6))
		assert.isTrue(submerged(line.foe, 5, -40.1))
	})
})
