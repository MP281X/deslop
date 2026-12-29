import {assert, it} from '@effect/vitest'

import {Wake} from './wake.ts'

import {f32, forRange} from '#rules/math.ts'
import {Bone} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

it('lets wind bend the tips, not their ties, then settles into curved strokes under reduced motion', () => {
	const head = new Bone()
	const air = {doze: 0, dt: 1 / 120, slack: 0, time: 0, wind: new Vec(5, 0, 0)}
	const wake = new Wake()
	const pose = new Float32Array(241 * 4)
	pose.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], 48)
	wake.write(pose)
	const still = new Float32Array(pose)
	forRange(0, 120, () => wake.step(head, air, {calm: false}))
	wake.write(pose)
	for (const at of [240, 932, 948]) {
		assert.deepStrictEqual(pose.subarray(at, at + 4), still.subarray(at, at + 4))
		assert.isAbove(f32(pose, at + 12), f32(still, at + 12) + 0.1)
		assert.strictEqual(f32(pose, at + 15), 0)
	}
	forRange(0, 600, () => wake.step(head, air, {calm: true}))
	wake.write(pose)
	const settled = new Float32Array(pose)
	forRange(0, 120, () => wake.step(head, air, {calm: true}))
	wake.write(pose)
	for (const at of [240, 932, 948]) {
		assert.closeTo(f32(pose, at + 12), f32(settled, at + 12), 0.0001)
		assert.closeTo(f32(pose, at + 13), f32(settled, at + 13), 0.0001)
		const chord = (2 * f32(pose, at) + f32(pose, at + 12)) / 3
		assert.isAbove(Math.abs(f32(pose, at + 4) - chord), 0.01)
	}
})
