import {assert, it} from '@effect/vitest'

import {unusualSpend} from './notifications.ts'

it('requires both a material amount and a spike above the payer’s normal hourly spend', () => {
	assert.isFalse(unusualSpend(4.99, 0))
	assert.isFalse(unusualSpend(6, 48))
	assert.isTrue(unusualSpend(6.01, 48))
	assert.isTrue(unusualSpend(5, 0))
})
