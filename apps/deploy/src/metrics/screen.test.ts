import {assert, it} from '@effect/vitest'

import {bytesLabel} from './screen.ts'

it('words bytes in decimal MB under a gigabyte and GB from one', () => {
	assert.strictEqual(bytesLabel(154e6), '154 MB')
	assert.strictEqual(bytesLabel(7.43e9), '7.4 GB')
	assert.strictEqual(bytesLabel(32e9), '32 GB')
})
