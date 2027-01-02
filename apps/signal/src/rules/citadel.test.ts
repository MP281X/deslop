import {assert, it} from '@effect/vitest'

import {Array, Function, Option} from 'effect'

import {Citadel} from './citadel.ts'
import {Country} from './country.ts'
import {Game} from './game.ts'
import {forRange} from './math.ts'
import {Vec} from './vector.ts'
import {ActorInput, HZ, Word, isGesture} from './wire.ts'

import {createTestLand} from '#test/land.ts'

it('a hold in flight names the same moving timber two tenths of a second later', () => {
	const fort = new Citadel(createTestLand())
	fort.pose(40)
	const sent = new ActorInput()
	const received = new ActorInput()
	const where = Array.map(fort.grips, grip => new Vec().set(grip.at))
	fort.pose(40 + HZ / 5)
	Array.forEach(fort.grips, (grip, i) => {
		sent.word = Word.Bite
		sent.who = grip.code
		assert.isTrue(isGesture(sent.gesture))
		received.ask(sent.gesture)
		assert.equal(received.word, Word.Bite)
		assert.equal(received.who, grip.code)
		if (i === 0) assert.isAbove(grip.at.distance(where[i] ?? grip.at), 0)
	})
})

it('a late friend finds the same tilted deck and the same permanent ruin without replaying the walk', () => {
	const land = createTestLand()
	const here = new Citadel(land)
	const there = new Citadel(land)
	for (const fort of [here, there]) {
		fort.cuts.set([80, 470, 0, 1311])
		fort.fell = 1311
		fort.turned = 183
	}
	forRange(0, 2000, t => {
		if (t % 17 === 0) here.pose(t)
	})
	here.pose(2000)
	there.pose(4000)
	Array.forEach(here.joints, (joint, i) => {
		const remote = there.joints[i]
		assert.isDefined(remote)
		assert.deepEqual(joint.at, remote.at)
		assert.deepEqual(joint.turn, remote.turn)
	})
})

it('two blades at one chain drop only its corner; a parry saves the next friend', () => {
	const land = new Country(Function.constant(0)).land(createTestLand())
	const game = new Game(land)
	const fort: Citadel = game.fort
	fort.active = true
	fort.pose(0)
	const inputs = Array.map(
		[
			[-3.72, -9.8, -Math.PI / 2],
			[-5.15, -7.95, Math.PI],
			[0, 2.4, Math.PI],
			[0, 6.1, Math.PI],
			[-2.25, -3.3, 0]
		] as const,
		(start, i) => {
			const [x, z, yaw] = start
			const p = fort.deck.point(new Vec(), x, 0, z)
			game.m.join(i, {x: p.x, y: p.y, yaw, z: p.z})
			const input = new ActorInput()
			input.way = yaw
			return input
		}
	)
	game.read()
	forRange(0, 330, t => {
		forRange(0, inputs.length, i => {
			const input = inputs[i]
			assert.isDefined(input)
			input.word = t === 120 && i < 2 ? Word.Cut : Word.None
			if (t === 180 && i === 2) input.word = Word.Parry
		})
		game.step(inputs)
	})
	assert.equal(fort.revision, 2)
	assert.isAbove(fort.turned, 180)
	assert.isAbove(fort.cuts[0] ?? 0, 120)
	assert.equal(fort.fell, 0)
	assert.equal(Option.getOrThrow(game.m.fighter(3)).hp, 100)
	const rider = Option.getOrThrow(game.m.fighter(4))
	assert.equal(rider.rider.part, 0)
	assert.closeTo(rider.rider.local.x, -2.25, 1e-8)
	assert.closeTo(rider.rider.local.z, -3.3, 1e-8)
	const page = new Float64Array(game.size)
	game.save(page)
	const late = new Game(land)
	assert.isTrue(late.load(page))
	assert.deepEqual(late.fort.deck.at, fort.deck.at)
	assert.deepEqual(late.fort.cuts, fort.cuts)
	assert.deepEqual(Option.getOrThrow(late.m.fighter(4)).rider.berth(), rider.rider.berth())
})
