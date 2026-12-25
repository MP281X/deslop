import {assert, describe, it} from '@effect/vitest'

import {Array} from 'effect'

import {Change, TODAY, VariantId, changed} from './contract.ts'

const ANTLERS = VariantId.make('antlers')
const SPRING = VariantId.make('spring')
const TALL = VariantId.make('tall')
const only = changed(TODAY, Change.cases.Lined.make({axis: 'giants', variants: [ANTLERS]}))
const leaning = Change.cases.Picked.make({axis: 'steering', variant: VariantId.make('leash')})
const heavy = Change.cases.Slid.make({slider: 'gravity', value: 40})

describe('what a game plays with', () => {
	it('keeps what two people changed at the same time', () => {
		const choice = changed(changed(TODAY, leaning), heavy)
		assert.strictEqual(choice.one.steering, 'leash')
		assert.strictEqual(choice.sliders.gravity, 40)
		assert.strictEqual(choice.one.look, TODAY.one.look)
	})

	it('always leaves a giant and some land, and lets everything to do together go', () => {
		const alone = changed(only, Change.cases.Turned.make({axis: 'giants', isOn: false, variant: ANTLERS}))
		const apart = Array.reduce(TODAY.several.together, TODAY, (choice, variant) =>
			changed(choice, Change.cases.Turned.make({axis: 'together', isOn: false, variant}))
		)
		assert.deepStrictEqual(alone.several.giants, [ANTLERS])
		assert.deepStrictEqual(apart.several.together, [])
	})

	it('has several giants at once, each only once', () => {
		const tall = Change.cases.Turned.make({axis: 'giants', isOn: true, variant: TALL})
		assert.deepStrictEqual(changed(changed(only, tall), tall).several.giants, [ANTLERS, TALL])
	})

	it('gives one rider a gift and nobody else', () => {
		const spring = Change.cases.Gave.make({gift: SPRING, place: 2})
		const [first = SPRING, second = SPRING, , last = SPRING] = TODAY.gifts
		assert.deepStrictEqual(changed(TODAY, spring).gifts, [first, second, SPRING, last])
	})

	it('keeps a slider within its ends', () => {
		const far = Change.cases.Slid.make({slider: 'gravity', value: 9000})
		assert.strictEqual(changed(TODAY, far).sliders.gravity, 56)
	})
})
