import {assert, it} from '@effect/vitest'

import {Function, Number} from 'effect'

import {bake, triangleOrder, VERTICES} from './terrain.ts'

import {Country} from '#rules/country.ts'
import {f32, forRange} from '#rules/math.ts'
import {PITCH} from '#rules/watershed.ts'

it('keeps worker tiles on the collision lattice across negative coordinates, LODs and long jumps', () => {
	const collision = new Country(Function.constant(1))
	const worker = new Country(Function.constant(1))
	const order = triangleOrder()
	for (const step of [1, 2, 4]) {
		for (const x of [15_600, -28_400, 15_600]) {
			const z = 14_200
			const tile = bake(worker, order, {key: 0, step, x, z}, [])
			assert.isDefined(tile.bytes)
			const vertices = new Float32Array(tile.bytes, 0, VERTICES / 4)
			forRange(0, 26 * 26, k => {
				const i = x + (k % 26) * step
				const j = z + Math.floor(k / 26) * step
				const point = collision.map.node(i, j)
				assert.strictEqual(f32(vertices, k * 16), Math.fround(i * PITCH))
				assert.strictEqual(f32(vertices, Number.increment(k * 16)), Math.fround(point.bed))
				assert.strictEqual(f32(vertices, k * 16 + 2), Math.fround(j * PITCH))
				assert.strictEqual(f32(vertices, k * 16 + 10), Math.fround(point.water))
			})
		}
	}
})
