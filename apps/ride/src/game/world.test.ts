import {assert, describe, it} from '@effect/vitest'

import {Array, Function, HashSet, MutableHashSet, Number, Option, Predicate, Struct, pipe} from 'effect'

import {lead} from './still.ts'
import {World} from './world.ts'

import {PARTS} from '#giants/crowd.ts'
import {GIANTS} from '#giants/list.ts'
import {GIFTS} from '#gifts/list.ts'
import {LAND} from '#land/list.ts'
import {LOOKS} from '#looks/list.ts'
import {Figures} from '#rig/figures.ts'
import {Change, Deed, NO_GIFT, News, PLACES, Run, TODAY, VariantId, Welcome, Word, changed} from '#room/contract.ts'
import type {Choice, Place} from '#room/contract.ts'
import {STEERINGS} from '#steering/list.ts'
import {hands} from '#together/hands.ts'
import {TOGETHER} from '#together/list.ts'
import {tall} from '#together/tall.ts'
import {throwUp} from '#together/throw.ts'

const FRAMES = 60
// Nobody has a gift.
const PLAIN = Array.reduce(PLACES, TODAY, (choice, place) =>
	changed(choice, Change.cases.Gave.make({gift: NO_GIFT, place}))
)

type Thumb = (seconds: number) => boolean

function alone() {
	return new World(new Figures(), Function.constVoid, {dice: 4711, run: Run.make('1')})
}

// Rides one game with this thumb, or the computer's, which is perfect. Says how many hearts broke of how many it passed.
function ride(seconds: number, options: {readonly choice?: Choice; readonly thumb?: Thumb} = {}) {
	const world = alone()
	world.choose(options.choice ?? TODAY)
	world.press()
	for (const frame of Array.range(1, seconds * FRAMES)) {
		if (Predicate.isUndefined(options.thumb)) lead(world)
		else if (options.thumb(frame / FRAMES)) world.press()
		else world.lift()
		world.step(1 / FRAMES)
	}
	const hearts = Array.filter(Array.fromIterable(world.giants.broke), broken => broken % PARTS === 0)
	return {
		broke: hearts.length,
		passed: world.giants.next(world.mine.rider.s + 8).n,
		tall: Array.countBy(hearts, broken => world.giants.read(broken).giant.isTall)
	}
}

describe('the ride', () => {
	it.each(GIANTS)('is won by a good thumb with $name', giant => {
		const change = Change.cases.Lined.make({axis: 'giants', variants: [giant.id]})
		const ridden = ride(90, {choice: changed(PLAIN, change)})
		assert.isAbove(ridden.passed, 5)
		assert.isAtLeast(ridden.broke * 2, ridden.passed)
		// Gifts carry everybody off their line now and then.
		const given = ride(90, {choice: changed(TODAY, change)})
		assert.isAtLeast(given.broke * 3, given.passed)
	})

	it('goes on past every giant under a thumb that never lifts', () => {
		for (const giant of GIANTS) {
			const choice = changed(TODAY, Change.cases.Lined.make({axis: 'giants', variants: [giant.id]}))
			assert.isAbove(ride(90, {choice, thumb: Function.constTrue}).passed, 4, giant.name)
		}
	})

	it('pays for timing, not for tapping or holding', () => {
		// Without friends and gifts, who would help.
		const lonely = Array.reduce(TOGETHER, PLAIN, (choice, rule) =>
			changed(choice, Change.cases.Turned.make({axis: 'together', isOn: false, variant: rule.id}))
		)
		const thumbs: readonly Thumb[] = [
			seconds => (seconds * 3) % 1 < 0.5,
			seconds => seconds % 1 < 0.5,
			Function.constTrue
		]
		const timed = ride(240, {choice: lonely}).broke
		for (const thumb of thumbs) assert.isBelow(ride(240, {choice: lonely, thumb}).broke * 3, timed)
	})

	it('has giants too tall for one, and nobody helps a phone on the table', () => {
		assert.isAtLeast(ride(120).tall, 3)
		// A friend's gift may throw whoever the computer rides up there.
		assert.strictEqual(ride(120, {choice: PLAIN, thumb: Function.constFalse}).tall, 0)
	})

	it('gives a heart to a thumb that comes down right before it, not to one that never left', () => {
		for (const isFresh of [true, false]) {
			const world = alone()
			world.press()
			if (isFresh) world.lift()
			for (const _ of Array.range(1, 2 * FRAMES)) world.step(1 / FRAMES)
			const giant = world.giants.get(0)
			world.mine.rider.start(giant.s - giant.front - 40, giant.x, giant.y)
			world.mine.rider.y = giant.y + giant.heart
			world.mine.rider.vs = 60
			world.mine.rider.vy = 0
			world.mine.rider.sure = true
			if (isFresh) world.press()
			for (const _ of Array.range(1, FRAMES)) world.step(1 / FRAMES)
			assert.strictEqual(world.giants.isBroken(giant), isFresh)
		}
	})

	it('takes back what the computer broke for show, but not what friends broke', () => {
		const world = alone()
		for (const _ of Array.range(1, 40 * FRAMES)) world.step(1 / FRAMES)
		assert.isAbove(MutableHashSet.size(world.giants.broke), 0)
		assert.lengthOf(world.save().broke, 0)
		// A part of a giant whose heart is gone only here.
		const [heart = 0] = Array.fromIterable(world.giants.broke)
		world.hear(News.cases.Broke.make({at: world.time, giant: Number.increment(heart), place: 1}))
		world.press()
		assert.deepStrictEqual(Array.fromIterable(world.giants.broke), [Number.increment(heart)])
		assert.lengthOf(world.won, 0)
	})

	it('loosens the heart of the tortoise with a soft landing, and the next press breaks it, but no thumb that rests', () => {
		const world = alone()
		world.choose(changed(TODAY, Change.cases.Lined.make({axis: 'giants', variants: [VariantId.make('tortoise')]})))
		const giant = world.giants.get(0)
		const landings = Array.map([true, false, true], (hold, landing) => {
			world.mine.rider.start(giant.s - giant.front, giant.x, giant.y)
			world.mine.rider.y = giant.y + giant.heart
			world.mine.rider.vs = 30
			world.mine.rider.vy = -10
			world.mine.rider.eased = true
			world.mine.rider.hold = hold
			world.time = Number.increment(landing)
			giant.move(1 / FRAMES, {all: [], now: world.time, people: []})
			world.meet(world.mine, 1 / FRAMES)
			return world.giants.isBroken(giant)
		})
		assert.deepStrictEqual(landings, [false, false, true])
	})

	it('can be won with every way to steer', () => {
		for (const steering of STEERINGS) {
			const pick = Change.cases.Picked.make({axis: 'steering', variant: steering.id})
			const ridden = ride(90, {choice: changed(TODAY, pick)})
			assert.isAtLeast(ridden.broke * 2, ridden.passed, steering.name)
		}
	})

	it('goes on steering under a thumb that never left when somebody picks another way', () => {
		const world = alone()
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

// A game of three people, seen from the first place, with everybody where a friend at this place says so.
function together(place: Place, ahead: number) {
	const world = alone()
	// The first press of all puts you elsewhere.
	world.press()
	world.lift()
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
		const giant = world.giants.get(5)
		world.hear(News.cases.Broke.make({at: 1, giant: giant.n * PARTS + 2, place: 1}))
		const late = alone()
		late.load(world.save())
		assert.isFalse(late.giants.isBroken(late.giants.get(giant.n)))
		assert.deepStrictEqual(Array.fromIterable(late.giants.get(giant.n).lost), [2])
	})

	it('at your old seat ride without your thumb, and what it dragged comes along to the new one', () => {
		const world = alone()
		// So close in the air they would take each other's hands.
		world.choose(changed(TODAY, Change.cases.Turned.make({axis: 'together', isOn: false, variant: hands.id})))
		world.press()
		world.step(1 / FRAMES)
		for (const n of Array.range(1, 6)) world.slide(n * 13, 0, n / FRAMES)
		const marks = Array.map(world.figures, figure => figure.mark())
		world.join(Welcome.make({marks, missed: [], people: [0, 1], place: 1, ride: world.save()}), {isLive: true})
		world.lift(1)
		world.move([world.mine.mark()], [0, 1], 0)
		for (const _ of Array.range(1, 18)) world.step(1 / FRAMES)
		assert.isFalse(world.figure(0).rider.hold)
		assert.isAbove(world.mine.rider.x, 5)
	})

	it('throw somebody at a heart, and every phone knows who threw whom', () => {
		const told = Array.empty<Deed>()
		const flyer = new World(
			new Figures(),
			deed => {
				told[told.length] = deed
			},
			{dice: 4711, run: Run.make('1')}
		)
		flyer.press()
		const giant = pipe(
			Array.makeBy(8, n => flyer.giants.get(n)),
			Array.findFirst(Struct.get('isTall')),
			Option.getOrThrow
		)
		const friend = flyer.figure(2)
		friend.appear(giant.s - 130, 0, 60)
		flyer.mine.rider.copy(friend.rider)
		flyer.mine.rider.y += 3
		flyer.mine.rider.air = true
		flyer.step(1 / FRAMES)
		const word = Word.make({rule: tall.id, to: 2, values: [giant.n]})
		assert.deepStrictEqual(told, [Deed.cases.Said.make({word})])
		flyer.lift()
		for (const _ of Array.range(1, 3 * FRAMES)) flyer.step(1 / FRAMES)
		assert.isTrue(flyer.giants.isBroken(giant))

		const other = together(1, 0)
		other.figure(2).appear(giant.s - 130, 0, 60)
		other.hear(News.cases.Said.make({place: 1, word}))
		for (const flown of [flyer.mine, other.figure(1)]) assert.isTrue(flown.isThrownBy(2, giant.n))
	})

	it('meet who joins them ahead, with room to try the thumb and near enough to come along', () => {
		for (const at of [0, 700, 1500, 2300]) {
			const world = alone()
			world.figure(1).rider.s = at
			world.move([world.figure(1).mark()], [0, 1], 0)
			world.press()
			assert.isTrue(Number.between(world.mine.rider.s - at, {maximum: 420, minimum: 45}), `from ${at}`)
			assert.isAbove(world.giants.next(world.mine.rider.s).s - world.mine.rider.s, 150)
		}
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

	it('get other land ahead without a step, the same as who joins later', () => {
		const world = together(1, 0)
		const giants = Change.cases.Turned.make({axis: 'giants', isOn: true, variant: VariantId.make('new')})
		const land = Change.cases.Picked.make({axis: 'land', variant: VariantId.make('hills')})
		const before = world.land.height(5, 290)
		world.hear(News.cases.Changed.make({at: 0, change: land, from: 300}))
		world.hear(News.cases.Changed.make({at: 0, change: giants, from: 900}))
		world.step(1 / FRAMES, Option.some(0))
		assert.strictEqual(world.land.height(5, 290), before)
		const joined = alone()
		joined.load(world.save())
		const heights = Array.makeBy(1400, s => world.land.height(5, s))
		for (const pair of Array.window(heights, 2)) assert.isBelow(Math.abs(pair[1] - pair[0]), 2)
		assert.deepStrictEqual(
			Array.makeBy(1400, s => joined.land.height(5, s)),
			heights
		)
		assert.isAbove(world.giants.next(301).s, 300)
		assert.strictEqual(world.land.here(400).id, 'meadow')
		assert.deepStrictEqual(joined.giants.next(1000).s, world.giants.next(1000).s)
	})
})

it('gives every variant a name of its own in its axis, and starts with what is played today', () => {
	for (const list of [GIANTS, GIFTS, LAND, LOOKS, STEERINGS, TOGETHER]) {
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(list, Struct.get('id')))), list.length)
	}
	assert.strictEqual(STEERINGS[0].id, TODAY.one.steering)
	assert.strictEqual(LOOKS[0].id, TODAY.one.look)
	assert.deepStrictEqual(Array.map(GIANTS, Struct.get('id')), TODAY.several.giants)
	assert.strictEqual(LAND[0].id, TODAY.one.land)
})
