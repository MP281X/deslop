import {assert, it} from '@effect/vitest'

import {Brush} from './brush.ts'
import {Edges} from './edges.ts'

import {f32} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

it('retains a short stroke, rebounds behind the moving feet and settles', () => {
	const brush = new Brush({edges: new Edges()})
	const pieces = new Float32Array(204)
	const tip = new Vec(3, 0.2, 4)
	brush.touch(1, pieces, tip, 0)
	brush.touch(1.016, pieces, tip, 1)
	brush.touch(1.032, pieces, tip, 0)
	assert.strictEqual(brush.words[11], 0)
	assert.strictEqual(brush.words[20], 3)
	assert.isAbove(f32(brush.words, 23), 0)
	brush.touch(1.16, pieces, tip, 0)
	assert.isBelow(f32(brush.words, 35), 0)
	brush.touch(1.3, pieces, tip, 0)
	assert.equal(brush.words[47], 0)
	brush.clear()
	assert.strictEqual(brush.words[3], 0)
})
