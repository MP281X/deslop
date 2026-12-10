import {assert, it} from '@effect/vitest'

import {bytesLabel, cpuPercentOf} from './screen.ts'

it('preserves a nonzero CPU reading under a tenth of a percent', () => {
	assert.strictEqual(cpuPercentOf(0), '0%')
	assert.strictEqual(cpuPercentOf(0.014), '0.014%')
})

it('words bytes in decimal MB under a gigabyte and GB from one', () => {
	assert.strictEqual(bytesLabel(154e6), '154 MB')
	assert.strictEqual(bytesLabel(7.43e9), '7.4 GB')
	assert.strictEqual(bytesLabel(32e9), '32 GB')
})
