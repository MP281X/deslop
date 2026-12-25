import {assert, describe, it} from '@effect/vitest'

import {Option} from 'effect'

import {Agreed} from './agreed.ts'
import {Change, News, TODAY, VariantId, changed} from './contract.ts'

const ANTLERS = VariantId.make('antlers')
const SPRING = VariantId.make('spring')
const TALL = VariantId.make('tall')
const direct = Change.cases.Picked.make({axis: 'steering', variant: VariantId.make('direct')})
const heavy = Change.cases.Slid.make({slider: 'gravity', value: 40})
const heavier = Change.cases.Slid.make({slider: 'gravity', value: 50})

// A phone at the second place, just joined.
function joined() {
	const agreed = new Agreed()
	agreed.hear(News.cases.Welcome.make({broke: [], choice: TODAY, near: Option.none(), place: 1, seconds: 0}))
	return agreed
}

describe('what a game plays with', () => {
	it('keeps what two people changed at the same time', () => {
		const choice = changed(changed(TODAY, direct), heavy)
		assert.strictEqual(choice.one.steering, 'direct')
		assert.strictEqual(choice.sliders.gravity, 40)
		assert.strictEqual(choice.one.look, TODAY.one.look)
	})

	it('always leaves a giant and some land, and lets everything to do together go', () => {
		const alone = changed(TODAY, Change.cases.Turned.make({axis: 'giants', isOn: false, variant: ANTLERS}))
		const apart = changed(
			TODAY,
			Change.cases.Turned.make({axis: 'together', isOn: false, variant: VariantId.make('throw')})
		)
		assert.deepStrictEqual(alone.several.giants, [ANTLERS])
		assert.deepStrictEqual(apart.several.together, [])
	})

	it('has several giants at once, each only once', () => {
		const tall = Change.cases.Turned.make({axis: 'giants', isOn: true, variant: TALL})
		assert.deepStrictEqual(changed(changed(TODAY, tall), tall).several.giants, [ANTLERS, TALL])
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

describe('what one phone plays with', () => {
	it('never goes back while the server still answers earlier changes', () => {
		const agreed = joined()
		const first = agreed.touch(heavy)
		const second = agreed.touch(heavier)
		agreed.hear(News.cases.Chosen.make({choice: changed(TODAY, heavy), count: first}))
		assert.strictEqual(agreed.choice().sliders.gravity, 50)
		agreed.hear(News.cases.Chosen.make({choice: changed(TODAY, heavier), count: second}))
		assert.strictEqual(agreed.choice().sliders.gravity, 50)
	})

	it('hears the others again after an answer went missing', () => {
		const agreed = joined()
		agreed.touch(heavy)
		const second = agreed.touch(heavier)
		agreed.hear(News.cases.Chosen.make({choice: TODAY, count: second}))
		assert.strictEqual(agreed.choice().sliders.gravity, TODAY.sliders.gravity)
	})

	it('takes what a friend changes, under what is still on its way', () => {
		const agreed = joined()
		agreed.touch(heavy)
		agreed.hear(News.cases.Chosen.make({choice: changed(TODAY, direct), count: 0}))
		assert.strictEqual(agreed.choice().one.steering, 'direct')
		assert.strictEqual(agreed.choice().sliders.gravity, 40)
	})

	it('goes on with its choice when the server is gone, and takes the game back when it returns', () => {
		const agreed = joined()
		agreed.touch(heavy)
		agreed.part()
		agreed.touch(direct)
		assert.strictEqual(agreed.choice().sliders.gravity, 40)
		assert.strictEqual(agreed.choice().one.steering, 'direct')
		agreed.hear(News.cases.Welcome.make({broke: [], choice: TODAY, near: Option.none(), place: 0, seconds: 0}))
		assert.deepStrictEqual(agreed.choice(), TODAY)
	})
})
