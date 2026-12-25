import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Option} from 'effect'

import {bandsOf, bowAt} from './bow.ts'
import {crowned} from './crown.ts'
import {gust} from './gust.ts'
import {tower} from './tower.ts'

import {Friends} from '#game/friends.ts'
import {World} from '#game/world.ts'
import {PARTS} from '#giants/crowd.ts'
import {Figures} from '#rig/figures.ts'
import {News, Run, Won} from '#room/contract.ts'

const FRAMES = 60
const FRAME = 1 / FRAMES

function alone() {
	return new World(new Figures(), Function.constVoid, {dice: 4711, run: Run.make('1')})
}

// Two people in the air, the first a little above the second.
function two() {
	const world = alone()
	const friend = world.figure(1)
	world.move([friend.mark()], [0, 1], 0)
	for (const place of world.people) world.figure(place).rider.launch(20)
	world.mine.rider.s = friend.rider.s
	world.mine.rider.x = friend.rider.x
	world.mine.rider.y = friend.rider.y + 2
	world.mine.rider.vy = -5
	world.mine.rider.thrown = 9
	friend.rider.thrown = 9
	return {friend: friend.rider, mine: world.mine.rider, rule: tower.rule(world), world}
}

describe('a tower', () => {
	it('is climbed with the thumb down and left with a leap', () => {
		const game = two()
		game.rule.step(game.world.mine, FRAME)
		assert.isTrue(Option.isNone(game.mine.on))
		game.mine.hold = true
		game.rule.step(game.world.mine, FRAME)
		assert.isTrue(Option.contains(game.mine.on, 1))
		for (const _ of Array.range(1, FRAMES)) game.rule.tie(FRAME)
		assert.closeTo(game.mine.y - game.friend.y, 3, 0.1)
		game.mine.hold = false
		for (const _ of Array.range(1, FRAMES)) game.rule.step(game.world.mine, FRAME)
		assert.isTrue(Option.isNone(game.mine.on))
		assert.isAbove(game.mine.vy, 20)
	})

	it('falls into place when two phones each put their rider on the other', () => {
		const game = two()
		game.mine.stand(Option.some(game.world.figure(1).place))
		game.friend.stand(Option.some(game.world.mine.place))
		game.rule.step(game.world.mine, FRAME)
		assert.isTrue(Option.isNone(game.mine.on))
		assert.isTrue(Option.isSome(game.friend.on))
	})

	it('lets go of somebody whom the computer rides from now on', () => {
		const game = two()
		game.friend.stand(Option.some(game.world.mine.place))
		new Friends(game.world).step(FRAME, [game.world.mine], [game.world.figure(1)])
		assert.isTrue(Option.isNone(game.friend.on))
	})
})

describe('the wind', () => {
	it('takes only whoever says so themselves, and only to a giant there is', () => {
		const game = two()
		const wind = gust.rule(game.world)
		wind.hear(game.world.mine, 1, [3])
		wind.hear(game.world.mine, 0, [4e9, 1e300, 0.5])
		wind.pull(game.world.mine, FRAME)
		assert.strictEqual(game.mine.vs, two().mine.vs)
	})
})

// Somebody breaks these giants, one after the other.
function broken(world: World, hearts: readonly Won[]) {
	for (const heart of hearts) {
		world.hear(News.cases.Broke.make({at: heart.at, giant: heart.giant * PARTS, place: heart.place}))
	}
}

describe('a rainbow', () => {
	it('has a band for each heart of these four giants, and the server says whose', () => {
		const game = two()
		const mine = Won.make({at: 2, giant: 5, place: 1})
		const hearts = [
			Won.make({at: 1, giant: 4, place: 0}),
			Won.make({at: 2.1, giant: 5, place: 3}),
			Won.make({at: 3, giant: 6, place: 2})
		]
		broken(game.world, [mine, ...Array.reverse(hearts)])
		game.world.time = 4
		const late = two().world
		late.load(game.world.save())
		for (const world of [game.world, late]) {
			assert.strictEqual(bowAt(world, world.giants.get(6).s - 50), 4)
			assert.deepStrictEqual(bandsOf(world, 4), hearts)
			assert.lengthOf(bandsOf(world, 0), 0)
		}
	})

	it('opens with its fourth heart for everybody at one moment, also for who hears of it late or comes in the middle', () => {
		const early = alone()
		for (const figure of early.figures) figure.appear(early.giants.get(3).s - 60 * figure.place, 30, 40)
		broken(early, [Won.make({at: 0, giant: 2, place: 1}), Won.make({at: 0, giant: 3, place: 1})])
		for (const _ of Array.range(1, 1.5 * FRAMES)) early.step(FRAME)
		const late = alone()
		late.load(early.save())
		for (const figure of late.figures) figure.appear(late.giants.get(3).s + 70, 0, 40)
		for (const world of [early, late]) {
			for (const _ of Array.range(1, 1.5 * FRAMES)) world.step(FRAME)
			for (const figure of world.figures) {
				assert.closeTo(figure.rider.s, world.giants.get(3).s + 3 * 60, 3)
				assert.closeTo(figure.rider.x - world.mine.rider.x, figure.place * 2.25, 0.5)
				assert.isAbove(figure.rider.y, world.land.base(figure.rider.s) + 20)
			}
		}
	})
})

describe('a crown', () => {
	it('is worn by the friend with the last heart, never by the computer, and by nobody alone', () => {
		const world = two().world
		broken(world, [Won.make({at: 0, giant: 0, place: 1}), Won.make({at: 1, giant: 1, place: 0})])
		assert.isTrue(Option.contains(crowned(world), 0))
		broken(world, [Won.make({at: 2, giant: 2, place: 1}), Won.make({at: 3, giant: 3, place: 2})])
		assert.isTrue(Option.contains(crowned(world), 1))
		world.move([], [0], 0)
		assert.isTrue(Option.isNone(crowned(world)))
	})
})
