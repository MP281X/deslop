import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {roomPosition} from './shared.ts'

// The folded Duo's installed page.
const DUO = {height: 678, width: 466}

it('places a mouse and a single finger the same way, clamped inside the shared viewport', () => {
	assert.deepStrictEqual(roomPosition([{clientX: 233, clientY: 339}], DUO), Option.some({x: 0.5, y: 0.5}))
	assert.deepStrictEqual(roomPosition([{clientX: 466, clientY: -4}], DUO), Option.some({x: 0.999999, y: 0}))
	assert.deepStrictEqual(roomPosition([{clientX: 10, clientY: 10}], {height: 0, width: 466}), Option.none())
})

it('ignores a pinch, whose fingers name no one place', () => {
	assert.deepStrictEqual(
		roomPosition(
			[
				{clientX: 100, clientY: 100},
				{clientX: 300, clientY: 500}
			],
			DUO
		),
		Option.none()
	)
	assert.deepStrictEqual(roomPosition([], DUO), Option.none())
})
