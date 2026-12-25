import {assert, it} from '@effect/vitest'

import {CORNERS, Unpacking, packed} from './pack.ts'

it('gives back what was packed, however little it does at a time', () => {
	const bytes = new Uint8Array(16 * 7)
	new Int16Array(bytes.buffer).set([32_767, -32_768, 0, 258, -1, 5, 6, 7, -32_768, 32_767, -1, 1, 2, 3, 4, 5, 9, -9])
	const unpacking = new Unpacking(packed(bytes, CORNERS), CORNERS)
	while (unpacking.step(2)) assert.lengthOf(unpacking.bytes, bytes.length)
	assert.deepStrictEqual(unpacking.bytes, bytes)
})
