import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Option, Predicate, Struct} from 'effect'

import {Masher, Reader} from './bots.ts'
import {Deed, isCutting, newFoe} from './foe.ts'
import {Hero} from './hero.ts'
import {forRange} from './math.ts'
import {toWorld} from './place.ts'
import {Timeline} from './timeline.ts'
import {DT, HZ, ticksIn} from './timings.ts'

import {PLACES} from '#places/list.ts'
import type {WorldId} from '#places/list.ts'

const BACK = 90

// A whole fight between players made of rules, on one machine.
class Bout {
	falls = 0
	seconds = 0
	targets: readonly number[] = []
	readonly timeline: Timeline

	constructor(world: WorldId, bots: readonly (Masher | Reader)[]) {
		const place = PLACES[world]
		const timeline = new Timeline(place, newFoe(place, 7), 0, BACK)
		const players = Array.map(bots, (bot, index) => {
			const turn = (index / bots.length) * Math.PI * 2
			const at = toWorld(place.site, 1 + 2.4 * Math.cos(turn), 0.8 + 1.3 * Math.sin(turn))
			const hero = new Hero(place, Number.increment(index))
			hero.warp([at[0], at[1] + 0.1, at[2], 0, 0])
			return {bot, hero}
		})
		this.timeline = timeline
		forRange(1, 90 * HZ, tick => {
			if (this.isWon) return
			timeline.advance(tick)
			for (const player of players) {
				player.hero.step(player.bot.play(player.hero, timeline), timeline)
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
	it('is won by whoever reads the signs, in every world', () => {
		for (const world of Struct.keys(PLACES)) assert.isTrue(new Bout(world, crowd(1)).isWon, world)
	})

	it('lasts for one and for eight, and the enemy goes for several of them', () => {
		const alone = new Bout('foundry', crowd(1))
		const many = new Bout('foundry', crowd(8))
		assert.isTrue(many.isWon)
		assert.isAbove(alone.seconds, 3)
		assert.isAbove(many.seconds, alone.seconds)
		assert.isBelow(many.seconds, 30)
		assert.isAbove(many.targets.length, 2)
	})

	it('is lost by whoever only strikes', () => {
		const bout = new Bout('foundry', [new Masher(5)])
		assert.isAbove(bout.falls, 0)
	})
})

// Until the enemy's blade is at somebody who stands before it.
function struck(ids: readonly number[]) {
	const at = toWorld(PLACES.foundry.site, 1.2, 0.8)
	const timeline = new Timeline(PLACES.foundry, newFoe(PLACES.foundry, 7), 0, BACK)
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
		const parry = Deed.cases.Answered.make({blow: timeline.foe.blow, by: 1, how: 'parry', n: 1, tick, x: 0, z: 0})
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
			by: 2,
			isHeavy: true,
			isLoaded: true,
			n: 1,
			tick: timeline.tick - ticksIn(0.7),
			x: 0,
			z: 0
		})
		assert.strictEqual(timeline.hearLate(before).tick, timeline.tick)
		timeline.advance(timeline.tick)
		assert.strictEqual(timeline.foe.blow, blow)
		assert.strictEqual(Option.getOrThrow(timeline.outcome(before)).result, 'landed')
	})

	it('counts once, however often it is told', () => {
		const timeline = struck([1])
		const cut = Deed.cases.Cut.make({by: 1, isHeavy: true, isLoaded: false, n: 1, tick: timeline.tick, x: 0, z: 0})
		timeline.hear(cut)
		timeline.advance(timeline.tick)
		const hp: number = timeline.foe.hp
		timeline.hear(cut)
		timeline.advance(timeline.tick)
		assert.isBelow(hp, 120)
		assert.strictEqual(timeline.foe.hp, hp)
	})
})

it('lets go of whoever was not heard of for a second', () => {
	const timeline = struck([1])
	timeline.advance(timeline.tick + 2 * HZ)
	assert.strictEqual(timeline.crowd(timeline.tick), 0)
	assert.notStrictEqual(timeline.foe.action, 'attack')
})
