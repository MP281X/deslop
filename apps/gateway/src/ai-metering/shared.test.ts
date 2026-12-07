import {assert, it} from '@effect/vitest'

import {uncertainCost} from './shared.ts'

const MEASURED = {costUsd: 1, estimatedCalls: 0, spendSource: 'balance', unknownCostCalls: 0} as const

it('marks a cost uncertain when its payer reports no exact spend or a call was estimated or unpriced', () => {
	assert.isFalse(uncertainCost(MEASURED))
	assert.isTrue(uncertainCost({...MEASURED, spendSource: 'byok'}))
	assert.isTrue(uncertainCost({...MEASURED, spendSource: 'openai'}))
	assert.isTrue(uncertainCost({...MEASURED, estimatedCalls: 1}))
	assert.isTrue(uncertainCost({...MEASURED, unknownCostCalls: 1}))
})
