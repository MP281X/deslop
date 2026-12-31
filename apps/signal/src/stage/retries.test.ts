import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {GRAPHICS, Retries} from './retries.ts'

it('gives up after three tries in a row without a picture, in play as at the opening', () => {
	const retries = new Retries(GRAPHICS)
	const waits = [Option.some(200), Option.some(800), Option.some(3200)]
	assert.deepStrictEqual(
		Array.makeBy(4, () => retries.next()),
		[...waits, Option.none()]
	)

	// It played, the device was lost, came back once, and was lost for good.
	const played = new Retries(GRAPHICS)
	played.works()
	assert.deepStrictEqual(played.next(), Option.some(200))
	assert.deepStrictEqual(played.next(), Option.some(800))
	played.works()
	assert.strictEqual(played.failures, 0)
	assert.deepStrictEqual(
		Array.makeBy(4, () => played.next()),
		[...waits, Option.none()]
	)
})
