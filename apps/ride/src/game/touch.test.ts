import {assert, describe, it} from '@effect/vitest'

import {Array, Effect, Function, Struct} from 'effect'

import {Touch} from './touch.ts'
import type {Said} from './touch.ts'

const MARK: readonly [number, number] = [296, 566]
const FREE: readonly [number, number] = [290, 300]

function thumb(options: {readonly isAir?: boolean; readonly isLast?: boolean} = {}) {
	const heard: {said: readonly Said[]} = {said: []}
	const touch = new Touch({
		free: Function.constVoid,
		isLast: Function.constant(options.isLast === true),
		say: said => {
			heard.said = [...heard.said, said]
		},
		wantsUp: Function.constant(0)
	})
	touch.size(382, 678, {left: 0, low: 0, right: 0})
	touch.air = options.isAir === true
	touch.tick(0)
	return {heard, touch}
}

// One finger, a point every eight milliseconds.
function stroke(touch: Touch, from: readonly [number, number], way: readonly [number, number], ms: number) {
	touch.down(1, from[0], from[1], 0)
	const steps = Math.ceil(ms / 8)
	for (const i of Array.range(1, steps)) {
		touch.move(1, from[0] + (way[0] * i) / steps, from[1] + (way[1] * i) / steps, i * 8)
		touch.tick(i * 8)
	}
	touch.up(1, steps * 8 + 4)
}

function words(said: readonly Said[]) {
	return Array.map(said, Struct.get('word'))
}

describe('what a thumb means', () => {
	it.effect.each([
		{isAir: false, to: [-6, -70] as const, word: 'jump' as const},
		{isAir: false, to: [6, 70] as const, word: 'dodge' as const},
		{isAir: true, to: [6, 70] as const, word: 'hit' as const},
		{isAir: false, to: [-80, 0] as const, word: 'dodge' as const},
		{isAir: false, to: [80, -4] as const, word: 'dodge' as const}
	])('on the mark a stroke to $to in the air $isAir is $word, quick or slow, and never turns the view', one =>
		Effect.sync(() => {
			for (const ms of [90, 500]) {
				const hand = thumb({isAir: one.isAir})
				stroke(hand.touch, MARK, one.to, ms)
				assert.deepStrictEqual(words(hand.heard.said), [one.word])
				hand.touch.tick(1000)
				assert.strictEqual(hand.touch.takeLook().x, 0)
			}
		})
	)

	it.effect.each([40, 90, 600])('beside the mark a slide of %s ms only turns the view', ms =>
		Effect.sync(() => {
			const hand = thumb()
			stroke(hand.touch, FREE, [-90, 0], ms)
			hand.touch.tick(2000)
			assert.deepStrictEqual(words(hand.heard.said), [])
			assert.isBelow(hand.touch.takeLook().x, -90 * 0.0072 * 0.95)
		})
	)

	it('hears a tap on the mark when the finger leaves, at once in the last instant before a blow, and none beside it', () => {
		for (const tap of [
			{at: MARK, heard: ['hit']},
			{at: FREE, heard: []}
		]) {
			const calm = thumb()
			calm.touch.down(1, tap.at[0], tap.at[1], 0)
			assert.deepStrictEqual(words(calm.heard.said), [])
			calm.touch.up(1, 70)
			assert.deepStrictEqual(words(calm.heard.said), tap.heard)
		}
		const late = thumb({isLast: true})
		late.touch.down(1, MARK[0], MARK[1], 0)
		assert.deepStrictEqual(words(late.heard.said), ['hit'])
	})

	it('puts a hit right that turns out to be a stroke', () => {
		const hand = thumb({isLast: true})
		stroke(hand.touch, MARK, [0, -70], 80)
		assert.deepStrictEqual(words(hand.heard.said), ['hit', 'jump'])
		assert.deepStrictEqual(Array.map(hand.heard.said, Struct.get('amend')), [false, true])
	})

	it.effect.each([false, true])('takes a thumb that rests for one hit, in the air %s', isAir =>
		Effect.sync(() => {
			const hand = thumb({isAir})
			hand.touch.down(1, MARK[0], MARK[1], 0)
			for (const t of [40, 100, 160, 400]) hand.touch.tick(t)
			hand.touch.up(1, 420)
			assert.deepStrictEqual(words(hand.heard.said), ['hit'])
		})
	)

	it('runs while the other thumb strokes', () => {
		const hand = thumb()
		hand.touch.down(7, 60, 560, 0)
		hand.touch.move(7, 60, 500, 16)
		stroke(hand.touch, MARK, [0, -70], 80)
		assert.closeTo(hand.touch.stick.y, 1, 0.01)
		assert.deepStrictEqual(words(hand.heard.said), ['jump'])
	})
})
