import {assert, it} from '@effect/vitest'

import {Array, Number, pipe} from 'effect'

import {panelPage, readEdge} from './panels.ts'

const PAGES = Array.cartesianWith([1, 2, 3, 5, 8] as const, [1, 2, 3, 5, 8, 13, 40, 407] as const, (slabs, count) => ({
	count,
	slabs
}))

it('fills a page of any width with one panel for each, the first the largest', () => {
	for (const shape of PAGES) {
		const name = `${shape.count} in ${shape.slabs}`
		const page = panelPage(shape.count, shape.slabs)
		assert.strictEqual(page.panels.length, shape.count, name)
		const quads = Array.map(page.panels, panel =>
			Array.map(panel.corners, corner => ({
				x: panel.box.x + corner.x * panel.box.width,
				y: panel.box.y + corner.y * panel.box.height
			}))
		)
		for (const corner of Array.flatten(quads)) {
			assert.isTrue(corner.x > -0.001 && corner.x < 1.001, name)
			assert.isTrue(corner.y > -0.001 && corner.y < page.height + 0.001, name)
		}
		const areas = Array.map(quads, quad =>
			Number.sumAll(Array.zipWith(quad, Array.rotate(quad, -1), (from, to) => (from.x * to.y - to.x * from.y) / 2))
		)
		assert.isTrue(
			pipe(
				areas,
				Array.drop(1),
				Array.every(area => area > 0 && area < (areas[0] ?? 0))
			),
			name
		)
		// Its middle is well inside, however it leans.
		for (const panel of page.panels) {
			const turns = Array.zipWith(
				panel.corners,
				Array.rotate(panel.corners, -1),
				(from, to) => (to.x - from.x) * (panel.centre.y - from.y) - (to.y - from.y) * (panel.centre.x - from.x)
			)
			assert.isTrue(
				Array.every(turns, turn => turn > 0.2),
				name
			)
		}
		// Only the gutters are left, so nothing overlaps and no gap stays.
		const filled = Number.sumAll(areas) / page.height
		assert.isTrue(filled < 1 && filled > 0.88, `${name}: ${filled}`)
	}
})

type Point = {readonly x: number; readonly y: number}

function areaOf(points: readonly Point[]) {
	return Number.sumAll(Array.zipWith(points, Array.rotate(points, -1), (from, to) => from.x * to.y - to.x * from.y)) / 2
}

it('darkens the share of a panel that was read, from its right', () => {
	const cases = pipe(
		PAGES,
		Array.flatMap(shape => panelPage(shape.count, shape.slabs).panels),
		Array.cartesianWith([0, 0.05, 0.5, 0.62, 0.95, 1], (panel, share) => ({
			corners: panel.corners,
			edge: readEdge(panel, share),
			share
		}))
	)
	for (const read of cases) {
		// How far right of the edge each corner lies, which cuts the dark part out of the panel.
		const corners = Array.map(read.corners, corner => ({
			...corner,
			past: corner.x - read.edge.top - (read.edge.bottom - read.edge.top) * corner.y
		}))
		const dark = Array.flatten(
			Array.zipWith(corners, Array.rotate(corners, -1), (from, to) => {
				const cut = from.past / (from.past - to.past)
				const crossed = {x: from.x + (to.x - from.x) * cut, y: from.y + (to.y - from.y) * cut}
				return [...(from.past >= 0 ? [from] : []), ...(from.past * to.past < 0 ? [crossed] : [])]
			})
		)
		assert.closeTo(areaOf(dark) / areaOf(read.corners), read.share, 0.04)
	}
})
