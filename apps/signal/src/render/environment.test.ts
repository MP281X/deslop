import {assert, it} from '@effect/vitest'

import {Function, Option} from 'effect'

import {Environment} from './environment.ts'

import {Game} from '#rules/game.ts'
import {WIND, WIND_UNIT} from '#rules/weather.ts'
import {HZ} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'

const NORMAL = {calm: false, resumed: false, wind: 1}
const HERE = {seconds: 1, x: 0, z: 0}

it('carries the same gust downstream, then through a slower material', () => {
	const air = new Environment()
	air.step(HERE, [], [], {...NORMAL, time: 1})
	const pressure = air.wind(0, 0)
	const x = WIND_UNIT.x * WIND.speed
	const z = WIND_UNIT.z * WIND.speed
	assert.notStrictEqual(air.wind(x, z), pressure)
	air.step(HERE, [], [], {...NORMAL, time: 2})
	assert.closeTo(air.wind(x, z), pressure, 0.00001)
	air.step(HERE, [], [], {...NORMAL, time: 2.5})
	assert.closeTo(air.wind(x, z, 0.5), pressure, 0.00001)
	air.step(HERE, [], [], {...NORMAL, calm: true, time: 2.6})
	assert.strictEqual(air.wind(x, z), 0)
})

it('remembers a wet step, not a backlog, a teleport or a hidden tab', () => {
	const game = new Game({...createTestLand(), water: Function.constant(0)})
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const body = Option.getOrThrow(game.m.fighter(0))
	const standing = [{at: body.place, body, colour: -1, down: false, ink: 0, left: 1, name: '', nth: 0}]
	const step = {
		dx: 0,
		dy: 0,
		dz: 0,
		full: false,
		material: 'stone' as const,
		move: 0,
		ms: 0,
		n: 'step' as const,
		power: 1,
		source: 0,
		target: 0,
		tick: HZ,
		x: 1,
		y: -0.15,
		z: 2
	}
	const air = new Environment()
	air.step({...HERE, seconds: 0.9}, standing, [], {...NORMAL, time: 0.9})
	air.step({...HERE, seconds: 1.05}, standing, [step], {...NORMAL, time: 1.05})
	assert.strictEqual(air.contacts[0][3], 1)
	assert.strictEqual(air.contacts[0][0], 1)
	assert.isBelow(air.contacts[0][2] ?? 0, 0)
	const cut = {...step, dx: -1, n: 'cut' as const, tick: HZ + 12}
	air.step({...HERE, seconds: 1.12}, standing, [cut], {...NORMAL, time: 1.12})
	assert.strictEqual(air.contacts[0][4], -1)
	assert.isAbove(air.contacts[0][6] ?? 0, air.contacts[1]?.[6] ?? 0)
	air.step({...HERE, seconds: 1.2}, standing, [{...step, tick: HZ + 22, y: 0.2}], {...NORMAL, time: 1.2})
	assert.strictEqual(air.contacts[0][7], 1)
	air.step({...HERE, seconds: 1.3}, standing, [step], {...NORMAL, resumed: true, time: 1.3})
	assert.strictEqual(air.contacts[0][3], 0)
	air.step({...HERE, seconds: 1.4}, standing, [step, {...step, tick: HZ + 35}], {...NORMAL, time: 1.4})
	assert.strictEqual(air.contacts[0][3], 0)
	air.step({...HERE, seconds: 1.5}, standing, [{...step, tick: HZ + 54, y: 0.2}], {...NORMAL, time: 1.5})
	assert.isAbove(air.contacts[0][3] ?? 0, 1.4)
	assert.strictEqual(air.contacts[0][7], 0)
	air.step({...HERE, seconds: 1.6, x: 5}, standing, [step], {...NORMAL, time: 1.6})
	assert.strictEqual(air.contacts[0][3], 0)
	air.step({...HERE, seconds: 1.7}, standing, [cut], {...NORMAL, calm: true, time: 1.7})
	assert.isTrue(air.contacts[0][3] === 0)
})

it('splashes once for every throw of the hook into water, and leaves his boots dry', () => {
	const game = new Game({...createTestLand(), water: Function.constant(0)})
	game.join(0, Option.some({x: 0, y: 0.5, yaw: 0, z: 0}))
	const body = Option.getOrThrow(game.m.fighter(0))
	const air = new Environment()
	air.step({...HERE, seconds: 0.9}, [], [], {...NORMAL, time: 0.9})
	air.step(HERE, [], [], {...NORMAL, time: 1})
	const under = Option.some({x: 5, y: -0.3, z: 0})
	air.dips(body, under)
	air.dips(body, under)
	assert.strictEqual(air.contacts[0][0], 5)
	assert.strictEqual(air.contacts[1]?.[3], 0)
	air.dips(body, Option.none())
	air.step({...HERE, seconds: 1.1}, [], [], {...NORMAL, time: 1.1})
	air.dips(body, under)
	assert.isAbove(air.contacts[0][3] ?? 0, 1)
	assert.isAbove(air.contacts[1]?.[3] ?? 0, 0)
	const step = {
		dx: 0,
		dy: 0,
		dz: 0,
		full: false,
		material: 'stone' as const,
		move: 0,
		ms: 0,
		n: 'step' as const,
		power: 1,
		source: 0,
		target: 0,
		tick: HZ * 1.2,
		x: 0,
		y: 0.5,
		z: 0
	}
	const standing = [{at: body.place, body, colour: -1, down: false, ink: 0, left: 1, name: '', nth: 0}]
	air.step({...HERE, seconds: 1.2}, standing, [step], {...NORMAL, time: 1.2})
	assert.strictEqual(air.contacts[0][0], 0)
	assert.strictEqual(air.contacts[0][7], 0)
})

it('stirs a puddle when the hook comes down on dry ground, and nothing while it hangs above', () => {
	const game = new Game(createTestLand())
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const body = Option.getOrThrow(game.m.fighter(0))
	const air = new Environment()
	air.step({...HERE, seconds: 0.9}, [], [], {...NORMAL, time: 0.9})
	air.step(HERE, [], [], {...NORMAL, time: 1})
	const ground = body.land.ground(3, 0)
	air.dips(body, Option.some({x: 3, y: ground + 2, z: 0}))
	assert.strictEqual(air.contacts[0][3], 0)
	air.dips(body, Option.some({x: 3, y: ground, z: 0}))
	assert.isAbove(air.contacts[0][3] ?? 0, 0)
	assert.strictEqual(air.contacts[0][7], 0)
})

it('waits for the water where it is shallow, and keeps a wet boot off a dry hook', () => {
	const game = new Game({...createTestLand(), water: x => (x < 2 ? 0.05 : -9)})
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const body = Option.getOrThrow(game.m.fighter(0))
	const air = new Environment()
	air.step({...HERE, seconds: 0.9}, [], [], {...NORMAL, time: 0.9})
	air.step(HERE, [], [], {...NORMAL, time: 1})
	air.dips(body, Option.some({x: 1, y: 0.09, z: 0}))
	assert.strictEqual(air.contacts[0][3], 0)
	air.dips(body, Option.some({x: 1, y: 0.02, z: 0}))
	assert.strictEqual(air.contacts[0][7], 1)
	air.dips(body, Option.none())
	const step = {
		dx: 0,
		dy: 0,
		dz: 0,
		full: false,
		material: 'stone' as const,
		move: 0,
		ms: 0,
		n: 'step' as const,
		power: 1,
		source: 0,
		target: 0,
		tick: HZ * 1.1,
		x: 0,
		y: 0,
		z: 0
	}
	const standing = [{at: body.place, body, colour: -1, down: false, ink: 0, left: 1, name: '', nth: 0}]
	air.step({...HERE, seconds: 1.1}, standing, [step], {...NORMAL, time: 1.1})
	assert.strictEqual(air.contacts[0][7], 1)
	air.dips(body, Option.some({x: 3, y: body.land.ground(3, 0), z: 0}))
	assert.strictEqual(air.contacts[0][0], 3)
	assert.strictEqual(air.contacts[0][7], 0)
})
