import {assert, describe, it} from '@effect/vitest'

import {Array, Effect, Function, Option, Struct} from 'effect'

import {Touch} from './touch.ts'
import type {Said} from './touch.ts'

function thumb(options: {readonly isAir?: boolean; readonly isLast?: boolean} = {}) {
	const heard: {ropes: number; said: readonly Said[]} = {ropes: 0, said: []}
	const touch = new Touch({
		free: Function.constVoid,
		isLast: Function.constant(options.isLast === true),
		likely: Function.constant({down: 0, left: 0, right: 0, up: 0}),
		rope: () => {
			heard.ropes += 1
		},
		say: said => {
			heard.said = [...heard.said, said]
		}
	})
	touch.size(382, 678, 0)
	touch.air = options.isAir === true
	touch.tick(0)
	return {heard, touch}
}

// One finger from the middle of the right side, a point every eight milliseconds.
function stroke(touch: Touch, to: readonly [number, number], ms: number) {
	touch.down(1, 280, 400, 0)
	const steps = Math.ceil(ms / 8)
	for (const i of Array.range(1, steps)) {
		touch.move(1, 280 + (to[0] * i) / steps, 400 + (to[1] * i) / steps, i * 8)
		touch.tick(i * 8)
	}
	touch.up(1, steps * 8 + 4)
}

function words(said: readonly Said[]) {
	return Array.map(said, Struct.get('what'))
}

describe('what a thumb means', () => {
	it.effect.each([
		{to: [-6, -70] as const, way: 'up'},
		{to: [6, 70] as const, way: 'down'},
		{to: [-80, 0] as const, way: 'left'},
		{to: [80, -4] as const, way: 'right'}
	])('reads a quick stroke: $way', one =>
		Effect.sync(() => {
			const hand = thumb()
			stroke(hand.touch, one.to, 90)
			assert.deepStrictEqual(words(hand.heard.said), [one.way])
			hand.touch.tick(1000)
			assert.isBelow(Math.abs(hand.touch.takeLook().x), 1e-6)
		})
	)

	it('reads a tap when the finger leaves, and at once in the last instant before a blow', () => {
		const calm = thumb()
		calm.touch.down(1, 280, 400, 0)
		assert.deepStrictEqual(words(calm.heard.said), [])
		calm.touch.up(1, 70)
		assert.deepStrictEqual(words(calm.heard.said), ['tap'])
		const late = thumb({isLast: true})
		late.touch.down(1, 280, 400, 0)
		assert.deepStrictEqual(words(late.heard.said), ['tap'])
	})

	it('turns the view with a slow drag and says nothing', () => {
		const hand = thumb()
		stroke(hand.touch, [90, 0], 600)
		hand.touch.tick(2000)
		assert.deepStrictEqual(words(hand.heard.said), [])
		assert.closeTo(hand.touch.takeLook().x, 90 * 0.0072, 0.02)
	})

	it('takes a thumb that rests in the air for the rope, once', () => {
		const hand = thumb({isAir: true})
		hand.touch.down(1, 280, 400, 0)
		for (const t of [40, 100, 160, 400]) hand.touch.tick(t)
		hand.touch.up(1, 420)
		assert.strictEqual(hand.heard.ropes, 1)
		assert.deepStrictEqual(words(hand.heard.said), [])
	})

	it('runs while the other thumb strikes', () => {
		const hand = thumb()
		hand.touch.down(7, 60, 560, 0)
		hand.touch.move(7, 60, 500, 16)
		stroke(hand.touch, [0, -70], 80)
		assert.closeTo(hand.touch.stick.y, 1, 0.01)
		assert.deepStrictEqual(words(hand.heard.said), ['up'])
		assert.isTrue(Option.isSome(hand.touch.done))
	})
})
