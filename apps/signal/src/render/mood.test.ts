import {assert, it} from '@effect/vitest'

import {hourOf} from './hour.ts'
import {MOOD, Mood} from './mood.ts'

import {f32, forRange} from '#rules/math.ts'

const DRY = hourOf({fog: 0, hour: 0, rain: 0, wind: 1})
const RAIN = hourOf({fog: 0, hour: 0, rain: 1, wind: 1})

it('leaves the ground wet long after the rain, under the violet air of no other hour', () => {
	const mood = new Mood()
	const run = MOOD.open(mood.words)
	mood.step(DRY, 0.1, 0)
	assert.strictEqual(mood.wet, 0)
	const noon = f32(run.air, 0)
	forRange(1, 200, i => {
		mood.step(RAIN, i * 0.1, 0)
	})
	assert.strictEqual(mood.wet, 1)
	assert.strictEqual(f32(run.lid, 0), 1)
	mood.step(DRY, 20, 0)
	assert.isAbove(mood.wet, 0.99)
	assert.isBelow(f32(run.lid, 0), 0.01)
	assert.isBelow(f32(run.air, 1), f32(run.air, 2))
	// A tab that slept does not dry it in one step.
	mood.step(DRY, 9000, 0)
	assert.isAbove(mood.wet, 0.99)
	forRange(0, 2700, i => {
		mood.step(DRY, 9000 + i * 0.1, 0)
	})
	assert.strictEqual(mood.wet, 0)
	assert.closeTo(f32(run.air, 0), noon, 0.00001)
})
