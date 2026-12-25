import {assert, describe, it} from '@effect/vitest'

import {Array, Function, HashSet, Number, Option, Struct} from 'effect'

import {GIFTS} from './list.ts'

import {World} from '#game/world.ts'
import {Figures} from '#rig/figures.ts'
import {Change, NO_GIFT, News, PLACES, TODAY, changed} from '#room/contract.ts'
import type {Place, VariantId} from '#room/contract.ts'

// Far from any giant.
const START = 560

// You ride at the last place, among people on phones of their own, and only this one of them has a gift.
function besides(carrier: Place, gift: VariantId) {
	const world = new World(new Figures(), {say: Function.constVoid, shatter: Function.constVoid}, 4711)
	const choice = Array.reduce(PLACES, TODAY, (now, place) =>
		changed(now, Change.cases.Gave.make({gift: place === carrier ? gift : NO_GIFT, place}))
	)
	world.choose(choice)
	world.hear(News.cases.Welcome.make({broke: [], choice, near: Option.none(), place: 3, seconds: 0}))
	world.hear(News.cases.Crew.make({owner: 0, places: PLACES}))
	for (const figure of world.figures) figure.rider.start(START, figure.home, world.land.height(figure.home, START))
	world.mine.rider.y -= 9
	world.mine.rider.air = false
	return world
}

// How high above the ground you come within a second while this friend comes down hard beside you.
function thrown(gift: VariantId, thumb: {readonly isDown: boolean}) {
	const world = besides(1, gift)
	world.figure(1).rider.vy = -60
	return Array.reduce(Array.range(1, 60), 0, most => {
		world.mine.rider.hold = thumb.isDown
		for (const place of [1, 3] as const) world.ride(world.figure(place), 1 / 60)
		world.time += 1 / 60
		return Number.max(most, world.mine.rider.y - world.land.height(world.mine.rider.x, world.mine.rider.s))
	})
}

describe('gifts', () => {
	it('gives every place one of its own, whoever comes when', () => {
		const known = HashSet.fromIterable(Array.map(GIFTS, Struct.get('id')))
		assert.strictEqual(HashSet.size(HashSet.fromIterable(TODAY.gifts)), PLACES.length)
		for (const gift of TODAY.gifts) assert.isTrue(HashSet.has(known, gift))
	})

	it("feels a friend's gift here without a word from their phone, and only with the thumb up", () => {
		const [, hit] = TODAY.gifts
		const gift = hit ?? NO_GIFT
		assert.isAbove(thrown(gift, {isDown: false}), thrown(NO_GIFT, {isDown: false}) + 5)
		assert.closeTo(thrown(gift, {isDown: true}), thrown(NO_GIFT, {isDown: true}), 0.5)
	})
})
