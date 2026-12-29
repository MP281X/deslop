import {assert, it} from '@effect/vitest'

import {Accent} from './accent.ts'
import {Biome} from './biome.ts'

import {moveOf} from '#rules/many.ts'
import {forRange} from '#rules/math.ts'

it('holds only a local contact for two or three pictures and never waits on a slow display', () => {
	const motion = {matches: false}
	const accent = new Accent(motion)
	const hit = {move: moveOf('heavy'), n: 'hit', source: 2, target: 3}
	assert.strictEqual(accent.punch([hit], 1, 100), 0)
	assert.isAbove(accent.punch([hit], 2, 101), 0)
	assert.isTrue(accent.hold(109))
	assert.isTrue(accent.hold(117))
	assert.isTrue(accent.hold(125))
	assert.isFalse(accent.hold(133))
	assert.strictEqual(accent.punch([], 2, 250), 0)
	const parry = {...hit, n: 'parry'}
	assert.isAbove(accent.punch([parry], 3, 300), 0)
	assert.isTrue(accent.hold(308))
	assert.isTrue(accent.hold(316))
	assert.isFalse(accent.hold(324))
	accent.punch([hit], 2, 400)
	assert.isFalse(accent.hold(450))
	motion.matches = true
	assert.strictEqual(accent.punch([parry], 3, 500), 0)
	assert.isFalse(accent.hold(508))
})

it('crossfades the road continuously and attenuates the quay above the water', () => {
	const biome = new Biome()
	forRange(0, 880, i => {
		biome.step(i, 0)
		assert.approximately(biome.bloom + biome.dust + biome.fire + biome.spray, 1, 1e-6)
		for (const weight of [biome.bloom, biome.dust, biome.fire, biome.spray]) assert.isAtLeast(weight, 0)
	})
	biome.step(110, 0)
	assert.strictEqual(biome.water, 1)
	biome.step(110, 30)
	assert.strictEqual(biome.water, 0)
})
