import {assert, describe, it} from '@effect/vitest'

import {Change, TODAY, VariantId, changed} from './contract.ts'

const touchA = Change.cases.Picked.make({axis: 'touch', variant: VariantId.make('a')})
const moreFriends = Change.cases.Slid.make({slider: 'friends', value: 4})

describe('what a fight plays with', () => {
	it('keeps what two people changed at the same time', () => {
		const choice = changed(changed(TODAY, touchA), moreFriends)
		assert.strictEqual(choice.one.touch, 'a')
		assert.strictEqual(choice.sliders.friends, 4)
		assert.strictEqual(choice.one.boss, TODAY.one.boss)
	})

	it('defaults touch to scheme b (stick and three marks)', () => {
		assert.strictEqual(TODAY.one.touch, 'b')
	})

	it('keeps a slider within its ends', () => {
		const far = Change.cases.Slid.make({slider: 'friends', value: 9000})
		assert.strictEqual(changed(TODAY, far).sliders.friends, 7)
		const low = Change.cases.Slid.make({slider: 'camera', value: -5})
		assert.strictEqual(changed(TODAY, low).sliders.camera, 0.75)
	})
})
