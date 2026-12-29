import {assert, describe, it} from '@effect/vitest'

import {MutableRef} from 'effect'

import {PALETTE, biomeAt, fillBiome} from './biome.ts'

import {f32, forRange, isFiniteNumber} from '#rules/math.ts'

describe('biome material palettes', () => {
	it('interpolates continuously across all road biomes without jumps', () => {
		const last = MutableRef.make(biomeAt(0))
		assert.isAbove(last.current.lit[0], 0.9)
		forRange(1, 171, step => {
			const next = biomeAt(step * 5)
			for (const c of [0, 1, 2]) {
				assert.isBelow(Math.abs((next.lit[c] ?? 0) - (last.current.lit[c] ?? 0)), 0.05)
				assert.isBelow(Math.abs((next.mist[c] ?? 0) - (last.current.mist[c] ?? 0)), 0.06)
				assert.isBelow(Math.abs((next.waterMid[c] ?? 0) - (last.current.waterMid[c] ?? 0)), 0.06)
			}
			last.current = next
		})
	})

	it('populates finite adapted palette channels across hours and rain', () => {
		const palette = new Float32Array(PALETTE)
		palette.set([0.09, 0.07, 0.12, 1], 20)
		for (const metres of [0, 220, 460, 720]) {
			for (const night of [0, 0.5, 1]) {
				for (const rain of [0, 1]) {
					fillBiome({metres, night, palette, rain})
					for (const value of palette) assert.isTrue(isFiniteNumber(value))
				}
			}
		}
		// Dusk warms the lit channel and cools the deep shadow channel toward violet-blue.
		fillBiome({metres: 470, night: 0.5, palette, rain: 0})
		assert.isAbove(f32(palette, 24), f32(palette, 26))
		assert.isAbove(f32(palette, 34), f32(palette, 33))
		// Water .w uniform slots match WGSL: waterLow.w=reflectWeight, waterMid.w=waterClarity, waterHigh.w=waterfallGlow, foam.w=foamReach.
		const refBiome = biomeAt(105)
		fillBiome({metres: 105, night: 0, palette, rain: 0})
		assert.closeTo(f32(palette, 47), refBiome.reflectWeight, 1e-5)
		assert.closeTo(f32(palette, 51), refBiome.waterClarity, 1e-5)
		assert.closeTo(f32(palette, 55), refBiome.waterfallGlow, 1e-5)
		assert.closeTo(f32(palette, 59), refBiome.foamReach, 1e-5)
	})
})
