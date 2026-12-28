import {assert, describe, it} from '@effect/vitest'

import {Option} from 'effect'

import {drawBlock, prepareCells, shapeInfoOf} from './pack.ts'
import type {BlockLayer, BlockModel} from './pack.ts'
import {FRAME, fillLight, makeNoiseTextureData, projectMatrix} from './palette.ts'

import {f32, isFiniteNumber} from '#rules/math.ts'

describe('renderer packing, lighting and projection', () => {
	it('prunes nearby wall leaks into pigment runs and writes offsets to instance word 19', () => {
		const instances = new Float32Array(20)
		// Axis X = (2, 0, 0), material 20 (wall), Y = (0, 3, 0), Z = (0, 0, 0.4), center = (5, 1.5, 0), u = 5, rule = 1
		instances.set([2, 0, 0, 20, 0, 3, 0, 0, 0, 0, 0.4, 5, 5, 1.5, 0, 1, 0.8, 0.7, 0.6, 1], 0)
		const layer: BlockLayer = {
			actors: Option.none(),
			chunks: new ArrayBuffer(32),
			drawing: Option.none(),
			drips: Option.some([
				{at: [5, 0, 0], h: 3, house: 42, kind: 'wall', n: [0, 1], u: 5, w: 4},
				{at: [5.2, 1.8, 0], h: 0.6, house: 42, kind: 'sill', n: [0, 1], u: 5.2, w: 0.8},
				{at: [25, 1.8, 0], h: 0.6, house: 42, kind: 'sill', n: [0, 1], u: 25, w: 0.8}
			]),
			inland: new Uint8Array(),
			instances,
			kind: 'block',
			lamps: Option.none(),
			poses: Option.none()
		}
		const marks = drawBlock(layer, []).marks
		// Header starts at word 8 -> vec4 index 2.
		assert.strictEqual(instances[19], 2)
		// 8 zero words + 8 header words + 4 words for the one nearby sill leak = 20 floats.
		assert.strictEqual(marks.length, 20)
		assert.strictEqual(marks[13], 1)
	})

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
		const regions = prepareCells(instances, runs, shapes, new Float32Array(8), new Uint8Array(1))
		assert.strictEqual(regions.bins.length, 1)
		assert.strictEqual(regions.colour.length, 1)
		assert.strictEqual(regions.rims.length, 1)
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
