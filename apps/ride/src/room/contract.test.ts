import {assert, describe, it} from '@effect/vitest'

import {Change, TODAY, VariantId, changed} from './contract.ts'

const otherLook = Change.cases.Picked.make({axis: 'look', variant: VariantId.make('a')})
const moreFriends = Change.cases.Slid.make({slider: 'friends', value: 4})

describe('what a fight plays with', () => {
	it('keeps what two people changed at the same time', () => {
		const choice = changed(changed(TODAY, otherLook), moreFriends)
		assert.strictEqual(choice.one.look, 'a')
		assert.strictEqual(choice.sliders.friends, 4)
		assert.strictEqual(choice.one.boss, TODAY.one.boss)
	})

	it('keeps a slider within its ends', () => {
		const far = Change.cases.Slid.make({slider: 'friends', value: 9000})
		assert.strictEqual(changed(TODAY, far).sliders.friends, 7)
		const low = Change.cases.Slid.make({slider: 'camera', value: -5})
		assert.strictEqual(changed(TODAY, low).sliders.camera, 0.75)
	})
})
