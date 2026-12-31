import {assert, it} from '@effect/vitest'

import {Function, MutableHashSet, Number, Option} from 'effect'

import {Game} from './game.ts'
import {keeperStep} from './keeper-strikes.ts'
import type {EnemyName} from './kinds.ts'
import {numberOfEnemy} from './kinds.ts'
import {forRange} from './math.ts'
import {makeBox} from './solid.ts'
import type {Solid} from './solid.ts'
import {ActorInput, FRIENDS, HZ, Word} from './wire.ts'

import {createTestLand, testEncounter} from '#test/land.ts'

const HOME = {x: 0, y: 0, yaw: 0, z: 0}
function duel(name: typeof EnemyName.Type, distance: number, solids: readonly Solid[] = []) {
	const approach = {...HOME, yaw: Math.PI, z: distance}
	const fight = testEncounter(HOME, {arena: Option.some({approach, fins: []}), population: [name], radius: 19})
	const land = {
		...createTestLand(),
		encounters: [fight],
		floor: Function.constant(0),
		ground: Function.constant(0),
		near: Function.constant(solids)
	}
	const game = new Game(land)
	game.join(0, Option.some(approach))
	game.join(FRIENDS, Option.some(HOME), {ground: 0, kind: numberOfEnemy(name), nth: 0})
	const hero = Option.getOrThrow(game.m.fighter(0))
	const keeper = Option.getOrThrow(game.m.fighter(FRIENDS))
	const input = new ActorInput()
	input.lock = FRIENDS
	return {game, hero, input, keeper, land}
}

it.each(['weight', 'rip'])('holds the course through a checkpoint, then rewards the plunge after %s', move => {
	const bout = duel('sentinel', 3.8)
	assert.isFalse(bout.hero.hook.reaches(FRIENDS))
	bout.keeper.start(move, {t: move === 'weight' ? 1.04 : 1.55})
	bout.keeper.act.reach = 0
	forRange(0, 2, () => bout.game.step([bout.input]))
	assert.isTrue(bout.hero.hook.reaches(FRIENDS))
	bout.input.word = Word.Hook
	bout.input.who = FRIENDS
	bout.game.step([bout.input])
	bout.input.done()
	forRange(0, 20, () => bout.game.step([bout.input]))
	assert.isTrue(bout.hero.hook.taut)
	const copy = new Game(bout.land)
	const page = new Float64Array(bout.game.size)
	bout.game.save(page)
	assert.isTrue(copy.load(page))
	forRange(0, 100, t => {
		if (t === 34) {
			assert.isAbove(bout.hero.alt, 2)
			bout.input.word = Word.Cut
		}
		bout.game.step([bout.input])
		copy.step([bout.input])
		bout.input.done()
	})
	assert.isAtLeast(bout.keeper.full - bout.keeper.hp, 60)
	const other = new Float64Array(bout.game.size)
	bout.game.save(page)
	copy.save(other)
	assert.deepStrictEqual(page, other)
})

it('keeps the pounce on the same friend and the same bearing after commitment', () => {
	const bout = duel('stalker', 3.7)
	forRange(0, HZ * 2, () => {
		if (bout.keeper.act.name !== 'bound' || bout.keeper.act.t < 0.49) bout.game.step([bout.input])
	})
	assert.equal(bout.keeper.act.name, 'bound')
	const bearing: number = bout.keeper.yaw
	const before = bout.keeper.hp / bout.keeper.full
	bout.game.join(1, Option.some({...HOME, x: 2}))
	forRange(0, 17, () => bout.game.step([bout.input, new ActorInput()]))
	assert.strictEqual(bout.keeper.foe.slot, bout.hero.slot)
	assert.closeTo(bout.keeper.hp / bout.keeper.full, before, 1e-6)
	assert.closeTo(bout.keeper.yaw, bearing, 0.01)
})

it.each([
	{at: 2, obstacle: 'between them'},
	{at: 5.3, obstacle: 'behind the hero'}
])('changes angle before the pounce when a fin is $obstacle', fin => {
	const bout = duel('stalker', 4, [makeBox({hx: 1.8, hz: 0.35, stand: false, x: 0, y0: 0, y1: 5, z: fin.at})])
	forRange(0, HZ * 6, () => {
		if (bout.keeper.act.name !== 'bound') bout.game.step([bout.input])
	})
	assert.equal(bout.keeper.act.name, 'bound')
	assert.isTrue(bout.keeper.clear())
	assert.isAbove(Math.abs(bout.keeper.place.x), 1)
})

it('commits in sight even when the player stays pressed to a long wall', () => {
	const bout = duel('stalker', 4, [makeBox({hx: 9, hz: 0.3, stand: false, x: 0, y0: 0, y1: 5, z: 4.65})])
	forRange(0, HZ * 11, () => {
		if (!bout.keeper.act.on) bout.game.step([bout.input])
	})
	assert.equal(bout.keeper.act.name, 'bound')
	assert.isTrue(bout.keeper.clear())
})

it('clips a claw at the wall without repeatedly stopping its swing', () => {
	const bout = duel('stalker', 2.5, [makeBox({hx: 3, hz: 0.2, stand: false, x: 0, y0: 0, y1: 5, z: 1.5})])
	bout.keeper.start('broadside', {reach: 0})
	forRange(0, HZ, () => bout.game.step([bout.input]))
	assert.equal(bout.hero.hp, bout.hero.full)
	assert.isAbove(bout.keeper.act.t, 0.94)
})

it.each(['breakwater', 'close', 'sluice'])('%s crosses a grounded hero once and passes below a jump', move => {
	for (const word of [Word.None, Word.Jump]) {
		const bout = duel(move === 'close' ? 'stalker' : 'sentinel', 3.5)
		bout.keeper.start(move)
		bout.keeper.act.reach = keeperStep(bout.keeper.act.def, 3.5)
		const hit: number = bout.keeper.act.def.harm
		const answer = Number.round((bout.keeper.act.def.touch + (move === 'sluice' ? -0.15 : 0.12)) * HZ, 0)
		forRange(0, 2 * HZ, t => {
			if (t === answer) bout.input.word = word
			bout.game.step([bout.input])
			bout.input.done()
		})
		assert.equal(bout.hero.full - bout.hero.hp, word === Word.Jump ? 0 : hit)
	}
})

it.each(['sentinel', 'stalker'] as const)('commits against a tight orbit around the %s', boss => {
	const bout = duel(boss, 5)
	const attacks = MutableHashSet.empty<number>()
	forRange(0, HZ * 9, () => {
		if (bout.hero.dead) return
		const bearing = Math.atan2(bout.keeper.place.x - bout.hero.place.x, bout.keeper.place.z - bout.hero.place.z) + 1.3
		bout.input.x = Math.sin(bearing)
		bout.input.z = Math.cos(bearing)
		bout.game.step([bout.input])
		if (bout.keeper.act.def.power > 0) MutableHashSet.add(attacks, bout.keeper.begun)
	})
	assert.isAtLeast(MutableHashSet.size(attacks), 3)
})
