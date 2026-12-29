import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Option, Predicate, Struct} from 'effect'

import {ARENA_ORIGIN, ARENA_PLACES, createDevArena, devArenaStretch} from './arena.ts'

import {screenKind, sliderTrack, sliderValueAt} from '#menu/controls.ts'
import {textWidth} from '#menu/glyphs.ts'
import {paper, tabRects} from '#menu/plans.ts'
import {isBlockLayer} from '#render/streams.ts'
import {STEP_HEIGHT} from '#rules/land.ts'

describe('upgraded dev arena and unified hand-drawn menu controls', () => {
	it('builds an open sparring court, stairs, enclosed ramp, 4 grapple rings, archway roof, water/slick bay and night lamps', () => {
		const arena = createDevArena()
		const ox = ARENA_ORIGIN[0]
		const oz = ARENA_ORIGIN[2]

		// Open central sparring court: flat floor and zero non-wall solids within 8 m of center.
		assert.strictEqual(arena.floor(ox, oz, 0), 0)
		assert.strictEqual(
			Array.countBy(arena.solids, solid => solid.far < 15 && Math.hypot(solid.centre.x - ox, solid.centre.z - oz) < 8),
			0
		)

		// Stairs and enclosed ramp ascend smoothly to the north terrace.
		const stepLow = arena.floor(ox, oz + 9.2, 0.5)
		const stepHigh = arena.floor(ox, oz + 12.6, 2.2)
		assert.isAbove(stepLow, 0)
		assert.isAbove(stepHigh, stepLow)
		const rampMid = arena.floor(ox + 6, oz + 11.16, 1.2)
		assert.isAbove(rampMid, 0.8)
		const terrace = arena.floor(ox, oz + 16, 2.2)
		assert.isAbove(terrace, 1.9)

		// 4-ring grapple chain: every link satisfies Hook's 3-22 m reach and >0.4 facing dot product.
		assert.strictEqual(arena.rings.length, 4)
		for (const i of [0, 1, 2]) {
			const from = arena.rings[i]?.to
			const next = arena.rings[Number.increment(i)]
			assert.isDefined(from)
			assert.isDefined(next)
			const far = Math.hypot(from.x - next.at.x, from.y + 1.3 - next.at.y, from.z - next.at.z)
			const facing = (from.x - next.at.x) * next.out.x + (from.z - next.at.z) * next.out.z
			assert.isAbove(far, 3)
			assert.isBelow(far, 22)
			assert.isAbove(facing, 0.4)
		}

		// Archway bay: real overhead roof collision underneath and standable roof deck on top.
		assert.strictEqual(arena.floor(ox + 14, oz + 3, 0), 0)
		assert.strictEqual(arena.roof(ox + 14, oz + 3, 1), 2.6)
		assert.strictEqual(arena.floor(ox + 14, oz + 3, 3.2), 3.2)
		assert.strictEqual(arena.roof(ox, oz, 1), Infinity)

		// Shallow water bay: wadeable water above depressed floor, easy step-out (< STEP_HEIGHT), exact 2 m tile alignment.
		const waterFloor = arena.floor(ox - 17, oz - 17, 0)
		const waterLevel = arena.water(ox - 17, oz - 17)
		assert.isAbove(waterLevel, waterFloor)
		assert.isBelow(Math.abs(waterFloor), STEP_HEIGHT)
		assert.strictEqual(arena.water(ox, oz), -Infinity)
		// Outside the basin boundary (-22..-12) is flat 0, never dropped.
		assert.strictEqual(arena.floor(ox - 23, oz - 17, 0), 0)

		// Slick slope bay triggers slick surface detection only on the slope.
		assert.isTrue(arena.slick(ox - 9, oz - 16, 0.5))
		assert.isFalse(arena.slick(ox, oz, 0))

		// Exact 1:1 visual/collision box parity.
		assert.strictEqual(arena.boxes.length, arena.solids.length)
		assert.strictEqual(ARENA_PLACES.length, 5)

		// Render stretch includes both land and water layers plus warm night lamps.
		const body = devArenaStretch(arena)
		assert.strictEqual(body.layers.length, 2)
		assert.isTrue(Option.isSome(body.lamps))
		const lamps = Option.getOrUndefined(body.lamps)
		assert.strictEqual(lamps?.length, arena.braziers.length * 4)

		const landLayer = body.layers[0]
		const waterLayer = body.layers[1]
		assert.isTrue(Predicate.isNotUndefined(landLayer) && !isBlockLayer(landLayer))
		assert.isTrue(Predicate.isNotUndefined(waterLayer) && !isBlockLayer(waterLayer))
		if (Predicate.isNotUndefined(landLayer) && !isBlockLayer(landLayer)) {
			assert.strictEqual(landLayer.kind, 'land')
			assert.isTrue(Option.isSome(landLayer.index))
			assert.isAbove(landLayer.draws[0]?.count ?? 0, 0)
		}
		if (Predicate.isNotUndefined(waterLayer) && !isBlockLayer(waterLayer)) {
			assert.strictEqual(waterLayer.kind, 'water')
			assert.isTrue(Option.isSome(waterLayer.index))
			assert.isAbove(waterLayer.draws[0]?.count ?? 0, 0)
		}
	})

	it('shares one responsive layout breakpoint, tab geometry, slider geometry and glyph width math', () => {
		assert.strictEqual(screenKind(382, 678), 'folded')
		assert.strictEqual(screenKind(466, 678), 'folded')
		assert.strictEqual(screenKind(669, 951), 'open')
		assert.strictEqual(screenKind(1512, 982), 'open')
		assert.strictEqual(screenKind(844, 390), 'sideways')

		for (const plan of [paper(382, 678), paper(1512, 982), paper(844, 390)]) {
			const guestTabs = tabRects(plan, {admin: false})
			const adminTabs = tabRects(plan, {admin: true})
			assert.deepStrictEqual(Array.map(guestTabs, Struct.get('tab')), ['settings', 'close'])
			assert.deepStrictEqual(Array.map(adminTabs, Struct.get('tab')), ['settings', 'dev', 'close'])
			// Tabs stay within the paper's tab bar without overlapping.
			for (const list of [guestTabs, adminTabs]) {
				const first = list[0]
				const last = list[Number.decrement(list.length)]
				assert.isDefined(first)
				assert.isDefined(last)
				assert.closeTo(first.rect[0], plan.tabBar.from, 0.01)
				assert.closeTo(last.rect[0] + last.rect[2], plan.tabBar.to, 0.01)
			}
		}

		const track = sliderTrack(256)
		assert.strictEqual(track.from, 40)
		assert.strictEqual(track.to, 248)
		assert.strictEqual(track.span, 208)

		assert.strictEqual(
			sliderValueAt({clientX: 146, left: 0, logicalWidth: 256, renderedWidth: 256, snaps: [0, 0.5, 1]}),
			0.5
		)
		assert.strictEqual(textWidth('', 2), 0)
		assert.isAbove(textWidth('SIGNAL', 2), textWidth('DEV', 2))
	})
})
