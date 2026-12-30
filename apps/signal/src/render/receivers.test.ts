import {assert, it} from '@effect/vitest'

import {boundStamps, extent} from './bounds.ts'
import {projectMatrix} from './palette.ts'
import {Receivers, TRAVEL_PAD} from './receivers.ts'

import {f32} from '#rules/math.ts'

it('keeps the light map only while all four receiver rays and the new eye fit its guard', () => {
	const cache = new Receivers()
	const view = new Float32Array(16)
	const inv = new Float32Array(8)
	function covers(yaw: number, aspect: number, sink = 0, x = 0) {
		projectMatrix({aspect, eye: [x, 0, 0], fov: 1.04, inv, out: view, pitch: -0.11, sink, yaw})
		return cache.covers([x, 0, 0], view, inv, sink)
	}
	assert.isTrue(covers(1, 1))
	cache.remember([0, 0, 0], view, {whole: false})
	assert.isTrue(covers(1.02, 1, 0.02, TRAVEL_PAD))
	assert.isFalse(covers(1, 1, 0, TRAVEL_PAD + 0.01))
	assert.isFalse(covers(1, 1, 0.2))
	assert.isFalse(covers(1, 1.3))
	assert.isFalse(covers(1 + Math.PI, 1))
	assert.isTrue(covers(1, 0.6))
})

it('bounds both LODs, the base and the lifted hoop after a quarter turn', () => {
	const solid = new Int16Array(10)
	solid.set([512, -512, 1024])
	const leaf = new Int16Array(10)
	leaf.set([2048, 1024, 256])
	const words = boundStamps(
		Float32Array.of(10, 7, 9, 7, 2, 4, 3, 0, 0, 1, 0, 6),
		extent(new Uint8Array(solid.buffer), new Uint8Array(leaf.buffer))
	)
	assert.strictEqual(f32(words, 13), 11)
	assert.isAbove(f32(words, 16), 3)
	assert.isAbove(f32(words, 17), 6)
	assert.isAbove(f32(words, 18), 4)
})
