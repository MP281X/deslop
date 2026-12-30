import {assert, it} from '@effect/vitest'

import {soles} from './cast.ts'

import {DOORMAN_LOOK, FOE_LOOK} from '#figure/looks.ts'

it('places each sole in the posed stance and scales the print with its boot', () => {
	const pieces = new Float32Array(20 * 12)
	// Turn left about the ankle and lift the right boot.
	pieces.set([0, 0, 1, 2, 0, 1, 0, 1, -1, 0, 0, 3], 15 * 12)
	pieces.set([1, 0, 0, 2, 0, 1, 0, 1.5, 0, 0, 1, 3], 16 * 12)
	const foe = soles(pieces, FOE_LOOK)
	assert.closeTo(foe[0] ?? 0, 2.064, 0.001)
	assert.strictEqual(foe[1], 1)
	assert.strictEqual(foe[2], Math.fround(3 - 0.108))
	assert.strictEqual(foe[4], Math.fround(2 - 0.108))
	assert.strictEqual(foe[5], 1.5)
	assert.strictEqual(soles(pieces)[3], 1)
	assert.isAbove(soles(pieces, DOORMAN_LOOK)[3] ?? 0, 2)
})
