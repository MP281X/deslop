import {assert, describe, it} from '@effect/vitest'

import {prepareCells, shapeInfoOf} from './pack.ts'
import type {BlockModel} from './pack.ts'
import {FRAME, fillLight, makeNoiseTextureData, projectMatrix} from './palette.ts'

import {f32, isFiniteNumber} from '#rules/math.ts'

describe('renderer packing, lighting and projection', () => {
	it('bins block instances into spatial cells and builds draw slots', () => {
		const model: BlockModel = {
			edges: new Float32Array(16),
			i: new Uint16Array([0, 1, 2]),
			levels: [],
			v: new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
		}
		const shapes = shapeInfoOf([model])
		const instances = new Float32Array(20)
		instances.set([1, 0, 0, 20, 0, 2, 0, 0, 0, 0, 1, 0, 3, 1, 4, 1, 0.9, 0.8, 0.7, 1], 0)
		const runs = new Uint32Array([0, 0, 0, 0, 0, 0, 1, 1])
		const regions = prepareCells(instances, runs, shapes, new Uint8Array(1))
		assert.strictEqual(regions.bins.length, 1)
		assert.strictEqual(regions.colour.length, 1)
		assert.strictEqual(regions.rims.length, 1)
	})

	it('keeps the longest draw distance in a mixed cell and defers moving bounds to their pose', () => {
		const shapes = shapeInfoOf([{edges: new Float32Array(), i: new Uint16Array(), levels: [], v: new Float32Array()}])
		const pieces = new Float32Array(60)
		pieces[0] = 3.2
		pieces[20] = 1
		pieces[40] = 1
		pieces[47] = 10
		function cells(start: number, count: number) {
			return prepareCells(pieces, new Uint32Array([0, 0, 0, 0, 0, start, count, 0]), shapes, new Uint8Array(3)).bins
		}
		assert.strictEqual(cells(1, 1)[0]?.reach, 48)
		assert.strictEqual(cells(0, 2)[0]?.reach, 105)
		assert.strictEqual(cells(2, 1)[0]?.reach, Infinity)
	})

	it('moves the horizon and street together at every depth below the sheet', () => {
		const view = new Float32Array(16)
		const inv = new Float32Array(16)
		const sink = 0.3
		projectMatrix({aspect: 2.16, eye: [0, 0, 0], fov: 1, inv, out: view, pitch: 0, sink, yaw: 0})
		// Looking along +Z, the optical axis projects below centre. Inverting
		// that ray for the sky must put it back on the horizontal.
		for (const distance of [2, 200]) {
			const y = (f32(view, 9) * distance + f32(view, 13)) / distance
			assert.closeTo(y, -sink, 1e-6)
			assert.closeTo(f32(inv, 5) * y + f32(inv, 13), 0, 1e-6)
		}
	})

	it('produces finite projection, lighting and deterministic noise', () => {
		const view = new Float32Array(16)
		const inv = new Float32Array(16)
		projectMatrix({aspect: 16 / 9, eye: [0, 2, -5], fov: 1, inv, out: view, pitch: -0.1, yaw: 0})
		for (const v of view) assert.isTrue(isFiniteNumber(v))
		for (const v of inv) assert.isTrue(isFiniteNumber(v))

		const frame = new Float32Array(FRAME)
		const palette = new Float32Array(24)
		fillLight({frame, night: 0.5, palette, rain: 0, sun: [-2.31, 0.265]})
		// Dusk sun is warm orange-red.
		assert.isAbove(f32(frame, 64), f32(frame, 66))

		const noiseA = makeNoiseTextureData()
		const noiseB = makeNoiseTextureData()
		assert.strictEqual(noiseA.length, 256 * 256 * 4)
		assert.strictEqual(noiseA[100], noiseB[100])
	})
})
