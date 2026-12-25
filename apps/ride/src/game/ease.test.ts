import {assert, describe, it} from '@effect/vitest'

import {Array, Number} from 'effect'

import {Ease} from './ease.ts'

const FRAME = 1000 / 60

// A phone that needs so many milliseconds for the whole picture and half of that for the least of it. A picture that is late waits for the next sixtieth of a second.
function rides(
	ease: Ease,
	seconds: number,
	options: {readonly full: number; readonly least?: number; readonly pause?: number}
) {
	return Array.makeBy(seconds * 60, n => {
		const before: number = ease.share
		const work = options.full * (1 - ease.share * 0.5)
		const frame = Number.max(options.least ?? FRAME, Math.ceil(work / FRAME) * FRAME)
		ease.beat(frame)
		// Something else makes it pause now and then.
		if (Number.increment(n) % ((options.pause ?? Infinity) * 60) === 0) ease.beat(150)
		return {frame, more: before - ease.share, share: ease.share}
	})
}

describe('a phone that cannot hold sixty pictures a second', () => {
	it('draws all of it as long as it can', () => {
		assert.isTrue(Array.every(rides(new Ease(), 60, {full: 12}), one => one.share === 0))
	})

	it('is spared as little as it takes, and rarely tries again', () => {
		const ease = new Ease()
		rides(ease, 20, {full: 20})
		const after = rides(ease, 300, {full: 20})
		assert.isBelow(
			Array.countBy(after, one => one.frame > FRAME),
			after.length * 0.02
		)
		assert.isTrue(Array.every(after, one => Number.between(one.share, {maximum: 0.45, minimum: 0.25})))
	})

	it('draws everything again once it can', () => {
		const ease = new Ease()
		rides(ease, 120, {full: 26})
		assert.isAbove(ease.share, 0.6)
		rides(ease, 300, {full: 12})
		assert.strictEqual(ease.share, 0)
	})

	it('loses nothing to a pause now and then', () => {
		assert.isTrue(Array.every(rides(new Ease(), 600, {full: 12, pause: 5}), one => one.share === 0))
	})

	it('gets nothing back while it only gets slower', () => {
		const ease = new Ease()
		for (const full of Array.range(18, 60)) rides(ease, 2, {full})
		assert.isAbove(ease.share, 0.9)
	})

	it('never draws much more from one picture to the next', () => {
		const all = rides(new Ease(), 120, {full: 12, least: FRAME * 2})
		assert.isTrue(Array.every(all, one => one.more < 0.05))
	})

	it('is held a second time as it was the first', () => {
		const ease = new Ease()
		rides(ease, 40, {full: 12, least: FRAME * 2})
		rides(ease, 60.3, {full: 12})
		rides(ease, 40, {full: 12, least: FRAME * 2})
		assert.strictEqual(ease.share, 0)
	})

	it('loses nothing when something else holds it at thirty, to save power', () => {
		const ease = new Ease()
		rides(ease, 40, {full: 12, least: FRAME * 2})
		assert.isTrue(Array.every(rides(ease, 60, {full: 12, least: FRAME * 2}), one => one.share === 0))
		// Not even for good when a moment is slower.
		rides(ease, 0.5, {full: 60, least: FRAME * 4})
		rides(ease, 60, {full: 12, least: FRAME * 2})
		assert.strictEqual(ease.share, 0)
	})

	it('draws all of it at thirty, however slow it once was', () => {
		const ease = new Ease()
		rides(ease, 120, {full: 60})
		rides(ease, 300, {full: 12})
		rides(ease, 40, {full: 12, least: FRAME * 2})
		assert.strictEqual(ease.share, 0)
	})

	it('draws all of it at thirty, also when it held sixty only with less', () => {
		const ease = new Ease()
		rides(ease, 120, {full: 38})
		rides(ease, 300, {full: 20})
		assert.isAbove(ease.share, 0.2)
		rides(ease, 40, {full: 20, least: FRAME * 2})
		assert.strictEqual(ease.share, 0)
	})
})
