import {assert, it} from '@effect/vitest'

import {Array, Number, Option} from 'effect'

import {indexContacts, MASK_WORDS} from './contacts.ts'
import {poolBounds} from './pool.ts'

import {u32} from '#rules/math.ts'
import {ACTORS} from '#rules/wire.ts'

it('indexes both sides of negative tile seams, including the last sole and all eight overlapping wakes', () => {
	const masks = new Uint32Array(MASK_WORDS)
	const feet = new Float32Array(ACTORS * 8)
	const heels = Array.makeBy(8, () => new Float32Array([0, 0, -0.2, 1, 1, 0, 3, 1]))
	indexContacts(masks, feet, ACTORS * 2, heels, 1.9)
	for (const tile of [0, 15, 240, 255]) {
		for (const word of [0, 1, 2]) assert.strictEqual(u32(masks, tile * 4 + word), Number.decrement(2 ** 32))
		assert.strictEqual(u32(masks, tile * 4 + 3), Number.decrement(2 ** 24))
	}
	assert.strictEqual(u32(masks, 7), 255 * 65_536)
	assert.strictEqual(u32(masks, 11), 0)
	indexContacts(masks, feet, 0, heels, 4)
	assert.isTrue(masks.every(word => word === 0))
})

it('keeps the reflection filter footprint through a crest and rejects a pool behind the eye', () => {
	const view = new Float32Array(16)
	view[0] = 0.01
	view[9] = 0.01
	view[15] = 1
	const wake = new Float32Array([0, 0, -0.2, 1, 1, 0, 3, 1])
	const still = poolBounds(view, [], 1)
	const moving = poolBounds(view, [wake], 1.2)
	assert.isTrue(Option.isSome(still))
	assert.isTrue(Option.isSome(moving))
	const a = Option.getOrThrow(still)
	const b = Option.getOrThrow(moving)
	assert.isBelow(b.left, a.left)
	assert.isAbove(b.bottom, a.bottom)
	assert.isAbove(a.right, 0.65)
	view[15] = -1
	assert.isTrue(Option.isNone(poolBounds(view, [], 1)))
})
