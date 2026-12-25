import {assert, describe, it} from '@effect/vitest'

import {Array, HashSet, Option, pipe} from 'effect'

import {Ground} from './ground.ts'
import {LAND, LANDS} from './list.ts'
import {Road} from './road.ts'

const WAY = {from: 0, hasTall: true, up: 0} as const
const EIGHT = Array.range(0, 7)

describe('the way without end', () => {
	it('lays the same land for somebody who joins late', () => {
		const ridden = new Road(LANDS, WAY)
		for (const n of Array.range(0, 3000)) ridden.next(ridden.stand(n).s)
		const far = ridden.stand(3000)
		const joined = new Road(LANDS, WAY)
		assert.strictEqual(joined.next(far.s - 50), 3000)
		assert.deepStrictEqual(joined.stand(3000), far)
		for (const back of Array.range(0, 200)) {
			assert.strictEqual(joined.height(7, far.s - back), ridden.height(7, far.s - back))
		}
	})

	it('shows every land once a round, and never one twice in a row', () => {
		const way = new Road(LANDS, WAY)
		const seen = Array.makeBy(LANDS.length * 30, n => way.view(way.stand(n * 8 + 3).s).behind.id)
		for (const round of Array.chunksOf(seen, LANDS.length)) {
			assert.strictEqual(HashSet.size(HashSet.fromIterable(round)), LANDS.length)
		}
		for (const pair of Array.window(seen, 2)) assert.notStrictEqual(pair[0], pair[1])
	})

	it('grows its giants through a land and starts the next one small', () => {
		const way = new Road(LANDS, WAY)
		for (const land of [0, 5, 900]) {
			const sizes = Array.map(EIGHT, n => way.stand(land * 8 + n).size)
			for (const pair of Array.window(sizes, 2)) assert.isAbove(pair[1], pair[0])
			assert.strictEqual(way.stand(land * 8 + 8).size, Option.getOrThrow(Array.head(sizes)))
		}
	})

	it('comes back to the height it began at, however far one rides', () => {
		const way = new Road(LANDS, WAY)
		assert.closeTo(way.stand(LANDS.length * 8 * 500).y, way.stand(0).y, 1e-6)
	})

	it('has no step anywhere, also where two lands meet', () => {
		const way = new Road(LANDS, WAY)
		const end = way.stand(LANDS.length * 8).s + 200
		const heights = Array.makeBy(Math.floor(end * 4), n => way.height(-20, n / 4))
		for (const pair of Array.window(heights, 2)) assert.isBelow(Math.abs(pair[1] - pair[0]), 1)
	})
})

describe('lands chosen one after the other', () => {
	it('shows each on its own ground, and turns the sky without a jump', () => {
		const chosen = pipe(
			LAND,
			Array.takeRight(4),
			Array.take(2),
			Array.map((trail, n) => ({first: 3 + n, from: 1300 + n * 200, hasTall: true, trail, up: 0}))
		)
		const land = new Ground(LAND[0])
		land.lay([{...WAY, first: 0, trail: LAND[0]}, ...chosen])
		for (const one of chosen) {
			assert.strictEqual(land.here(one.from + 150).id, one.trail.id)
			assert.strictEqual(land.view(one.from + 40).ahead.id, one.trail.id)
		}
		const turned = Array.makeBy(1200, m => land.turned(1000 + m))
		for (const pair of Array.window(turned, 2)) assert.isTrue(pair[1] === 0 || Math.abs(pair[1] - pair[0]) < 0.05)
	})
})
