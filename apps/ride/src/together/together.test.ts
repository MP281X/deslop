import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Option} from 'effect'

import {gust} from './gust.ts'
import {tower} from './tower.ts'

import {Friends} from '#game/friends.ts'
import {World} from '#game/world.ts'
import {Figures} from '#rig/figures.ts'
import {Run} from '#room/contract.ts'

const FRAMES = 60
const FRAME = 1 / FRAMES

// Two people in the air, the first a little above the second.
function two() {
	const world = new World(new Figures(), Function.constVoid, {dice: 4711, run: Run.make('1')})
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
