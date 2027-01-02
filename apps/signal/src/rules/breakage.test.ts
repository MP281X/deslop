import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, pipe} from 'effect'

import {Chronicle} from './events.ts'
import {Game} from './game.ts'
import {forRange} from './math.ts'
import {makeBox, makePost} from './solid.ts'
import {dress, fit, timber} from './stock.ts'
import {LAMP_DROP, FALL} from './wreckage.ts'

import {createTestLand} from '#test/land.ts'

it('keeps old cuts through replay, late arrival and a distant change without blocking a walker', () => {
	const walls = Array.makeBy(161, n => {
		const x = 40 * n
		const wall = makeBox({a: 0, hx: 0.5, hz: 0.5, name: 'crates', stand: true, x, y0: 0, y1: 1, z: 0})

		fit(wall, {at: [x, 0, 0], outdoors: true, part: 'crates', seed: 1, size: [1, 1, 1], turn: [1, 0]})

		return wall
	})
	const land = {...createTestLand(), near: Function.constant(walls)}
	const game = new Game(land)
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: -2}))
	const who = Option.getOrThrow(game.m.fighter(0))
	const clock = new Chronicle()
	const replay = new Game(land)
	const last = walls[160]
	assert.isDefined(last)
	Array.forEach(walls, (wall, i) => {
		game.breakage.step(Number.increment(i), [], 0)
		if (i === 160) replay.breakage.take(game.breakage)
		assert.isTrue(game.breakage.hit(wall, who, clock, {force: 6}))
	})
	assert.isTrue(replay.breakage.stands(last))
	const changed = Option.getOrThrow(game.breakage.changes(160))
	assert.strictEqual(changed.length, 38)
	replay.breakage.receive(changed)
	assert.isFalse(replay.breakage.stands(last))
	const page = new Float64Array(game.size)
	game.save(page)
	const joined = new Game(land)
	assert.isTrue(joined.load(game.breakage.snapshot(page)))
	assert.isEmpty(joined.land.near(0, 0, 3))
	assert.isTrue(Array.every(walls, wall => !joined.breakage.stands(wall)))
})

it('drops a cut light before igniting the oil; rain stops the chain', () => {
	const goods = dress([{at: [0, 0, 0], outdoors: true, part: 'stall', seed: 1, size: [2.8, 2.6, 2], turn: [1, 0]}])
	const game = new Game({
		...createTestLand(),
		floor: Function.constant(0),
		near: Function.constant(goods.targets),
		water: Function.constant(-1)
	})
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: -2}))
	const who = Option.getOrThrow(game.m.fighter(0))
	const lamp = pipe(
		goods.targets,
		Array.findFirst(wall => wall.name === 'lamp'),
		Option.getOrThrow
	)
	game.breakage.step(1, [], 0)
	assert.isTrue(game.breakage.hit(lamp, who, new Chronicle(), {force: 3}))
	forRange(2, Number.increment(LAMP_DROP), tick => game.breakage.step(tick, [], 0))
	assert.strictEqual(game.breakage.active[0]?.fire, 0)
	forRange(Number.increment(LAMP_DROP), LAMP_DROP + 34, tick => game.breakage.step(tick, [], 0))
	assert.strictEqual(game.breakage.active.length, 2)
	assert.isTrue(Array.every(game.breakage.active, s => s.out > LAMP_DROP + 33))
	game.breakage.step(LAMP_DROP + 34, [], 1)
	assert.isTrue(Array.every(game.breakage.active, s => s.out === LAMP_DROP + 34))
})

it('only a hard hit fells a young tree and only its landing hurts', () => {
	const tree = makePost({name: 'birch', r: 0.22, x: 0, y0: -1, y1: 6, z: 0})
	timber(tree)
	const game = new Game({...createTestLand(), floor: Function.constant(0), near: Function.constant([tree])})
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 3}))
	const fighter = Option.getOrThrow(game.m.fighter(0))
	const health: number = fighter.hp
	const clock = new Chronicle()
	game.breakage.step(1, [{fighter}], 0)
	assert.isFalse(game.breakage.hit(tree, fighter, clock, {force: 1}))
	assert.isTrue(game.breakage.stands(tree))
	assert.isTrue(game.breakage.hit(tree, fighter, clock, {angle: 0, force: 6}))
	assert.isEmpty(game.land.near(0, 0, 1))
	forRange(2, Number.increment(FALL), tick => game.breakage.step(tick, [{fighter}], 0))
	assert.strictEqual(fighter.hp, health)
	forRange(Number.increment(FALL), FALL + 9, tick => game.breakage.step(tick, [{fighter}], 0))
	assert.strictEqual(fighter.hp, health - 18)
})

it('scores the struck floor once, without hiding a prop there, and carries the blow direction to another page', () => {
	const wall = makeBox({a: 0, hx: 0.5, hz: 0.5, name: 'crates', stand: true, x: 0, y0: 0, y1: 1, z: 0})

	fit(wall, {at: [0, 0, 0], outdoors: true, part: 'crates', seed: 1, size: [1, 1, 1], turn: [1, 0]})

	const land = {...createTestLand(), floor: Function.constant(0), water: Function.constant(-1)}
	const game = new Game(land)
	const other = new Game(land)
	const at = {x: 0, y: 0, z: 0}
	game.join(0, Option.some({...at, yaw: 0, z: -2}))
	game.breakage.step(1, [], 0)
	game.breakage.trace('gouge', {...at, y: 0.2}, 0, land)
	game.breakage.trace('impact', at, 0, {...land, water: Function.constant(1)})
	assert.isTrue(game.breakage.empty)
	game.breakage.trace('skid', at, 0, land)
	game.breakage.trace('skid', {...at, x: 0.4}, 0, land)
	assert.strictEqual(game.breakage.active.length, 1)
	assert.isTrue(game.breakage.stands(wall))
	assert.isTrue(game.breakage.hit(wall, Option.getOrThrow(game.m.fighter(0)), new Chronicle(), {angle: -1.5, force: 8}))
	other.breakage.receive(Option.getOrThrow(game.breakage.changes(0)))
	assert.strictEqual(other.breakage.active.length, 2)
	assert.isFalse(other.breakage.stands(wall))
	assert.isDefined(wall.stock)
	assert.strictEqual(other.breakage.find(wall.stock)?.angle, -1.5)
})
