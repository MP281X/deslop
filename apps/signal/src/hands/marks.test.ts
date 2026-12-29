import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Predicate} from 'effect'

import {nameMetrics, placeLabels} from './marks.ts'
import type {LabelBox} from './marks.ts'

function touches(a: LabelBox, b: LabelBox) {
	return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
}

function assertNoOverlaps(placed: readonly {readonly box: LabelBox}[], bars: readonly LabelBox[]) {
	for (const i of Array.range(0, Number.decrement(placed.length))) {
		const a = placed[i]
		if (Predicate.isNotUndefined(a)) {
			for (const bar of bars) assert.isFalse(touches(a.box, bar))
			for (const j of Array.range(Number.increment(i), Number.decrement(placed.length))) {
				const b = placed[j]
				if (Predicate.isNotUndefined(b)) assert.isFalse(touches(a.box, b.box))
			}
		}
	}
}

describe('friend name sizing and de-overlap', () => {
	it('scales capitals and ink together from distant to nearby and downed friends', () => {
		const near = nameMetrics(3, {down: false})
		const mid = nameMetrics(12, {down: false})
		const edge = nameMetrics(24.9, {down: false})
		const downNear = nameMetrics(3, {down: true})
		assert.closeTo(6 * near.unit, 10.26, 0.001)
		assert.closeTo(near.half, 0.93, 0.001)
		assert.closeTo(near.rim, 0.78, 0.001)
		assert.isAbove(near.unit, mid.unit)
		assert.isAbove(mid.unit, edge.unit)
		assert.closeTo(6 * edge.unit, 8.55, 0.01)
		assert.closeTo(6 * downNear.unit, 13.275, 0.001)
		assert.isAbove(downNear.half, near.half)
		assert.isAbove(downNear.rim, near.rim)
		// Quieter than full-alpha life bars and lock dots while standing.
		assert.isBelow(near.alpha, 0.92)
		assert.isAbove(near.alpha, 0.75)
		assert.isBelow(edge.half, near.half)
		assert.isBelow(edge.rim, near.rim)
	})

	it('stacks four crowded friends cleanly with zero overlapping names or life bars', () => {
		const friends = [
			{down: false, far: 3.1, name: 'DUSK FLINT', x: 750, y: 420},
			{down: false, far: 3.6, name: 'SLOW ARCH', x: 758, y: 418},
			{down: false, far: 4.2, name: 'MARA07', x: 745, y: 415},
			{down: false, far: 4.8, name: 'SALT REED', x: 754, y: 412}
		]
		const bars = Array.map(friends, one => ({
			x0: one.x - 30,
			x1: one.x + 30,
			y0: one.y - 11,
			y1: Number.decrement(one.y)
		}))
		const placed = placeLabels(friends, bars, {high: 982, left: 0, right: 0, top: 0, wide: 1512})
		assert.strictEqual(placed.length, 4)
		assertNoOverlaps(placed, bars)
	})

	it('stays non-overlapping under a top inset and clears the own top-left life bar on phone sizes', () => {
		const topFriends = [
			{down: false, far: 3.2, name: 'DUSK FLINT', x: 230, y: 12},
			{down: false, far: 3.4, name: 'SLOW ARCH', x: 235, y: 14},
			{down: false, far: 3.6, name: 'COLD GALE', x: 228, y: 16},
			{down: false, far: 3.8, name: 'DARK SHALE', x: 232, y: 18}
		]
		for (const bounds of [
			{high: 982, left: 0, right: 0, top: 60, wide: 1512},
			{high: 678, left: 0, right: 0, top: 60, wide: 466},
			{high: 951, left: 0, right: 0, top: 60, wide: 669}
		]) {
			const placed = placeLabels(topFriends, [], bounds)
			assert.strictEqual(placed.length, 4)
			for (const one of placed) assert.isAtLeast(one.y, bounds.top + 6)
			assertNoOverlaps(placed, [])
		}

		// Friend near top-left must not cover the player's own life stroke.
		const ownBar: LabelBox = {x0: 14, x1: 158, y0: 13, y1: 27}
		const placed = placeLabels([{down: false, far: 3.5, name: 'DUSK FLINT', x: 90, y: 48}], [ownBar], {
			high: 678,
			left: 0,
			right: 0,
			top: 0,
			wide: 466
		})
		assert.strictEqual(placed.length, 1)
		assertNoOverlaps(placed, [ownBar])
	})
})
