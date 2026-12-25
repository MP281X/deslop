import {assert, describe, it} from '@effect/vitest'

import {Array, Function, HashSet, Option, Struct} from 'effect'

import type {Figure} from './figure.ts'
import {World} from './world.ts'

import {PARTS} from '#giants/crowd.ts'
import {GIANTS} from '#giants/list.ts'
import {GIFTS} from '#gifts/list.ts'
import {LAND} from '#land/list.ts'
import {LOOKS} from '#looks/list.ts'
import {Figures} from '#rig/figures.ts'
import {Change, News, Run, TODAY, Word, changed} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'
import {STEERINGS} from '#steering/list.ts'
import {TOGETHER} from '#together/list.ts'
import {throwUp} from '#together/throw.ts'

const FRAMES = 60

// Where the thumb is: down, and how far to the right.
type Thumb = (mine: Figure, seconds: number, world: World) => {readonly isDown: boolean; readonly right: number}

// The computer's: it goes for the heart, and slides to its side.
function perfect(mine: Figure, _seconds: number, world: World) {
	const giant = world.giants.next(mine.rider.s + 6)
	return {
		isDown: world.pilot.hunts(mine.rider, giant),
		right: (giant.target(mine.rider, mine.home) - mine.rider.x) * 10
	}
}

function alone() {
	return new World(new Figures(), Function.constVoid, {dice: 4711, run: Run.make('1')})
}

// Rides one game with this thumb, and says how many hearts broke of how many it passed.
function ride(seconds: number, thumb: Thumb, choice = TODAY) {
	const world = alone()
	world.choose(choice)
	world.press()
	for (const frame of Array.range(1, seconds * FRAMES)) {
		const wants = thumb(world.mine, frame / FRAMES, world)
		if (!wants.isDown) world.lift()
		else if (!world.mine.rider.hold) world.press()
		world.slide(wants.right, 0)
		world.step(1 / FRAMES)
	}
	return {
		broke: Array.countBy(world.giants.broke, broken => broken % PARTS === 0),
		passed: world.giants.next(world.mine.rider.s + 8).n
	}
}

describe('the ride', () => {
	it('is won by a good thumb with every giant', () => {
		for (const giant of GIANTS) {
			const ridden = ride(90, perfect, changed(TODAY, Change.cases.Lined.make({axis: 'giants', variants: [giant.id]})))
			assert.isAbove(ridden.passed, 5)
			assert.isAtLeast(ridden.broke * 2, ridden.passed, giant.name)
		}
	})

	it('pays for timing, not for tapping or holding', () => {
		// Without friends, who would help.
		const lonely = changed(TODAY, Change.cases.Turned.make({axis: 'together', isOn: false, variant: throwUp.id}))
		const thumbs: readonly Thumb[] = [
			(_, seconds) => ({isDown: (seconds * 3) % 1 < 0.5, right: 0}),
			(_, seconds) => ({isDown: seconds % 1 < 0.5, right: 0}),
			Function.constant({isDown: true, right: 0})
		]
		const timed = ride(120, perfect, lonely).broke
		for (const thumb of thumbs) assert.isBelow(ride(120, thumb, lonely).broke * 4, timed)
	})

	it('can be won with every way to steer', () => {
		for (const steering of STEERINGS) {
			const pick = Change.cases.Picked.make({axis: 'steering', variant: steering.id})
			const ridden = ride(60, perfect, changed(TODAY, pick))
			assert.isAtLeast(ridden.broke * 2, ridden.passed, steering.name)
		}
	})
})

// A game of three people, seen from the first place, with everybody where a friend at this place says so.
function together(place: Place, ahead: number) {
	const world = alone()
	world.figure(place).rider.s = world.mine.rider.s + ahead
	world.move(
		Array.map(world.others(world.mine), friend => friend.mark()),
		[0, 1, 2],
		0
	)
	return world
}

// How fast you are a moment after this rider was heard far ahead.
function speedBehind(place: Place) {
	const world = together(place, 200)
	world.press()
	for (const _ of Array.range(1, 20)) world.step(1 / FRAMES)
	return world.mine.rider.speed()
}

function thrown(place: Place, to: Place) {
	return News.cases.Said.make({place, word: Word.make({rule: throwUp.id, to, values: []})})
}

describe('friends', () => {
	it('push whom they landed on, on every phone', () => {
		const world = together(1, 0)
		world.mine.rider.along = 40
		world.figure(1).rider.along = 40
		world.hear(thrown(2, 1))
		assert.strictEqual(world.mine.rider.along, 40)
		assert.isAbove(world.figure(1).rider.along, 40)
		world.hear(thrown(2, 0))
		assert.isAbove(world.mine.rider.along, 40)
	})

	it('keep what came off a giant from growing back for whoever comes later', () => {
		const world = together(1, 0)
		const giant = world.giants.get(4)
		world.hear(News.cases.Broke.make({giant: giant.n * PARTS + 2, place: 1}))
		const late = alone()
		late.load(world.save())
		assert.isFalse(late.giants.isBroken(late.giants.get(giant.n)))
		assert.deepStrictEqual(Array.fromIterable(late.giants.get(giant.n).lost), [2])
	})

	it('are followed by the wind, the computer is not', () => {
		assert.isAbove(speedBehind(2), speedBehind(3) + 5)
	})

	it('hear of a change before it begins, and other land lies ahead', () => {
		const world = together(1, 0)
		const change = Change.cases.Slid.make({slider: 'gravity', value: 40})
		world.hear(News.cases.Changed.make({at: 0.5, change, from: 300}))
		world.step(1 / FRAMES, Option.some(0.4))
		assert.strictEqual(world.choice.sliders.gravity, TODAY.sliders.gravity)
		world.step(1 / FRAMES, Option.some(0.5))
		assert.strictEqual(world.choice.sliders.gravity, 40)
	})
})

it('gives every variant a name of its own in its axis, and starts with what is played today', () => {
	for (const list of [GIANTS, GIFTS, LAND, LOOKS, STEERINGS, TOGETHER]) {
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(list, Struct.get('id')))), list.length)
	}
	assert.strictEqual(STEERINGS[0].id, TODAY.one.steering)
	assert.strictEqual(LOOKS[0].id, TODAY.one.look)
	assert.deepStrictEqual(Array.map(GIANTS, Struct.get('id')), TODAY.several.giants)
	assert.deepStrictEqual([LAND[0].id], TODAY.several.land)
})
