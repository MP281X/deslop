import {assert, it} from '@effect/vitest'

import {Array, Number} from 'effect'

import {indexContacts, MASK_WORDS} from './contacts.ts'

import {u32} from '#rules/math.ts'
import {ACTORS} from '#rules/wire.ts'

it('indexes both sides of negative tile seams, including the last sole and all eight overlapping wakes', () => {
	const masks = new Uint32Array(MASK_WORDS)
	const feet = new Float32Array(ACTORS * 8)
	const heels = Array.makeBy(8, () => new Float32Array([0, 0, -0.2, 1, 1, 0, 3, 1]))
	indexContacts(masks, {count: ACTORS * 2, feet}, heels, 1.9)
	for (const tile of [0, 15, 240, 255]) {
		for (const word of [0, 1, 2]) assert.strictEqual(u32(masks, tile * 4 + word), Number.decrement(2 ** 32))
		assert.strictEqual(u32(masks, tile * 4 + 3), Number.decrement(2 ** 24))
	}
	assert.strictEqual(u32(masks, 7), 255 * 65_536)
	assert.strictEqual(u32(masks, 11), 0)
	indexContacts(masks, {count: 0, feet}, heels, 4)
	assert.isTrue(masks.every(word => word === 0))
})
