import {assert, describe, it} from '@effect/vitest'

import {Option, Predicate} from 'effect'

import {ARENA_ORIGIN, ARENA_PLACES, createDevArena, devArenaStretch} from './arena.ts'

import {screenKind, sliderTrack, sliderValueAt} from '#menu/controls.ts'
import {textWidth} from '#menu/glyphs.ts'
import {isBlockLayer} from '#render/streams.ts'

describe('dev arena and unified menu controls', () => {
	it('builds a flat floor, stairs, terrace, obstacles, hook rings and valid render stretch', () => {
		const arena = createDevArena()
		const ox = ARENA_ORIGIN[0]
		const oz = ARENA_ORIGIN[2]
		// Flat center floor
		assert.strictEqual(arena.floor(ox, oz, 0), 0)
		// Stairs ascend smoothly
		const stepLow = arena.floor(ox, oz + 9.2, 0.5)
		const stepHigh = arena.floor(ox, oz + 12.6, 2.2)
		assert.isAbove(stepLow, 0)
		assert.isAbove(stepHigh, stepLow)
		// Raised terrace top
		const terrace = arena.floor(ox, oz + 16, 2.2)
		assert.isAbove(terrace, 1.9)
		// Hook rings and obstacles exist
		assert.isAbove(arena.rings.length, 0)
		assert.isAbove(arena.solids.length, 4)
		assert.isAbove(ARENA_PLACES.length, 3)

		const body = devArenaStretch(arena)
		assert.strictEqual(body.layers.length, 1)
		const layer = body.layers[0]
		assert.isTrue(Predicate.isNotUndefined(layer))
		if (Predicate.isNotUndefined(layer) && !isBlockLayer(layer)) {
			assert.strictEqual(layer.kind, 'land')
			assert.isTrue(Option.isSome(layer.index))
			assert.isAbove(layer.draws.length, 0)
			assert.isAbove(layer.draws[0]?.count ?? 0, 0)
		}
	})

	it('shares one responsive layout breakpoint, slider geometry and glyph width math', () => {
		assert.strictEqual(screenKind(382, 678), 'folded')
		assert.strictEqual(screenKind(466, 678), 'folded')
		assert.strictEqual(screenKind(669, 951), 'open')
		assert.strictEqual(screenKind(1512, 982), 'open')
		assert.strictEqual(screenKind(844, 390), 'sideways')

		const track = sliderTrack(256)
		assert.strictEqual(track.from, 40)
		assert.strictEqual(track.to, 248)
		assert.strictEqual(track.span, 208)

		// Snaps to midpoint within threshold
		assert.strictEqual(
			sliderValueAt({clientX: 146, left: 0, logicalWidth: 256, renderedWidth: 256, snaps: [0, 0.5, 1]}),
			0.5
		)
		assert.strictEqual(textWidth('', 2), 0)
		assert.isAbove(textWidth('SIGNAL', 2), textWidth('DEV', 2))
	})
})
