import {assert, describe, it} from '@effect/vitest'

import {Array, Function, HashSet, MutableHashSet, Number, Option, Struct} from 'effect'

import type {Figure} from './figure.ts'
import {World} from './world.ts'

import {GIANTS} from '#giants/list.ts'
import {GIFTS} from '#gifts/list.ts'
import {LAND} from '#land/list.ts'
import {LOOKS} from '#looks/list.ts'
import {Figures} from '#rig/figures.ts'
import {Change, Mark, News, TODAY, VariantId, Word, changed} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'
import {STEERINGS} from '#steering/list.ts'
import {TOGETHER} from '#together/list.ts'
import {throwUp} from '#together/throw.ts'

const FRAMES = 60

type Thumb = (mine: Figure, seconds: number, world: World) => boolean

function perfect(mine: Figure, _seconds: number, world: World) {
	return world.pilot.holds(mine.rider, world.giants.next(mine.rider.s + 6))
}

// Rides one game with this thumb, and says how many hearts broke of how many it passed.
function ride(seconds: number, thumb: Thumb, choice = TODAY) {
	const world = new World(new Figures(), {say: Function.constVoid, shatter: Function.constVoid}, 4711)
	world.choose(choice)
	world.press()
	for (const frame of Array.range(1, seconds * FRAMES)) {
		if (thumb(world.mine, frame / FRAMES, world)) world.press()
		else world.lift()
		world.step(1 / FRAMES)
	}
	return {broke: MutableHashSet.size(world.giants.broke), passed: world.giants.next(world.mine.rider.s + 8).n}
}

describe('the ride', () => {
	it('breaks all hearts but one for a perfect thumb', () => {
		const ridden = ride(120, perfect)
		assert.isAbove(ridden.passed, 5)
		assert.isAtLeast(Number.increment(ridden.broke), ridden.passed)
	})

	it('pays for timing, not for tapping or holding', () => {
		// Without friends, who would help.
		const alone = changed(TODAY, Change.cases.Turned.make({axis: 'together', isOn: false, variant: throwUp.id}))
		const thumbs: readonly Thumb[] = [
			(_, seconds) => (seconds * 3) % 1 < 0.5,
			(_, seconds) => seconds % 1 < 0.5,
			Function.constTrue
		]
		const timed = ride(120, perfect, alone).broke
		for (const thumb of thumbs) assert.isBelow(ride(120, thumb, alone).broke * 4, timed)
	})

	it('can be won with every way to steer', () => {
		for (const steering of STEERINGS) {
			const pick = Change.cases.Picked.make({axis: 'steering', variant: steering.id})
			const ridden = ride(60, perfect, changed(TODAY, pick))
			assert.isAtLeast(ridden.broke * 2, ridden.passed, steering.name)
		}
	})

	it('goes on steering under a thumb that never left when somebody picks another way', () => {
		const world = new World(new Figures(), {say: Function.constVoid, shatter: Function.constVoid}, 4711)
		world.press()
		world.slide(30, 0, 0.1)
		world.step(1 / FRAMES)
		world.choose(changed(TODAY, Change.cases.Picked.make({axis: 'steering', variant: VariantId.make('drag')})))
		world.step(1 / FRAMES)
		world.slide(-30, 0, 0.2)
		for (const _ of Array.range(1, FRAMES)) world.step(1 / FRAMES)
		assert.isBelow(world.mine.rider.x, -5)
	})
})

// A phone at the second of three taken places.
function joined() {
	const world = new World(new Figures(), {say: Function.constVoid, shatter: Function.constVoid}, 4711)
	world.hear(News.cases.Welcome.make({broke: [], choice: TODAY, near: Option.none(), place: 1, seconds: 0}))
	world.hear(News.cases.Crew.make({owner: 0, places: [0, 1, 2]}))
	return world
}

// How fast you are a moment after this rider was heard far ahead.
function speedBehind(place: Place) {
	const world = joined()
	world.press()
	world
		.figure(place)
		.hear(
			Mark.make({
				air: false,
				hold: false,
				place,
				s: world.mine.rider.s + 200,
				speed: 30,
				thrown: false,
				vs: 30,
				vx: 0,
				vy: 0,
				x: 0,
				y: 0
			})
		)
	for (const _ of Array.range(1, 20)) world.step(1 / FRAMES)
	return world.mine.rider.speed()
}

describe('friends', () => {
	it('pushes only the friend somebody landed on', () => {
		const world = joined()
		world.mine.rider.along = 40
		world.hear(News.cases.Said.make({from: 0, word: Word.make({rule: throwUp.id, to: 2, values: []})}))
		assert.strictEqual(world.mine.rider.along, 40)
		world.hear(News.cases.Said.make({from: 0, word: Word.make({rule: throwUp.id, to: 1, values: []})}))
		assert.isAbove(world.mine.rider.along, 40)
	})

	it('puts its arms down in a new game too', () => {
		const world = joined()
		world.time = 500
		world.mine.waveUntil = 500.25
		world.hear(News.cases.Welcome.make({broke: [], choice: TODAY, near: Option.none(), place: 1, seconds: 0}))
		assert.closeTo(world.mine.waveUntil, 0.25, 1e-9)
	})

	it('sends the wind after people, not after the computer', () => {
		assert.isAbove(speedBehind(2), speedBehind(3) + 5)
	})
})

it('gives every variant a name of its own in its axis, and starts with what is played today', () => {
	for (const list of [GIANTS, GIFTS, LAND, LOOKS, STEERINGS, TOGETHER]) {
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(list, Struct.get('id')))), list.length)
	}
	assert.strictEqual(STEERINGS[0].id, TODAY.one.steering)
	assert.strictEqual(LOOKS[0].id, TODAY.one.look)
	assert.deepStrictEqual([GIANTS[0].id], TODAY.several.giants)
	assert.deepStrictEqual([LAND[0].id], TODAY.several.land)
})
