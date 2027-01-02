import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option} from 'effect'

import {Lie, cirque, liftAt, windOf} from './blackcomb.ts'
import {climateAt} from './climate.ts'
import {Country} from './country.ts'
import {Errand} from './errand.ts'
import {exactHypot} from './exact.ts'
import {handlingOf} from './handling.ts'
import {forRange, larger, smaller} from './math.ts'
import {PITCH} from './survey.ts'
import {terrain} from './terrain.ts'
import type {Floor} from './terrain.ts'
import {Watershed} from './watershed.ts'

import {createTestLand} from '#test/land.ts'

// tan(38°)
const STEEP = 0.7813

// Everything one can walk to from some floors, over slopes no steeper than 38 degrees.
function strolled(grid: ReturnType<typeof terrain>, from: readonly Floor[], inside: (at: Floor['at']) => boolean) {
	// oxlint-disable-next-line no-restricted-globals -- Floors are asked for by identity, and visited while they are added.
	const seen = new Set(from)
	for (const floor of seen) {
		const next = Array.filter(
			grid.passages(floor),
			path => path.kind === 0 && Math.abs(path.floor.at.y - floor.at.y) <= STEEP * path.cost && inside(path.floor.at)
		)
		for (const path of next) seen.add(path.floor)
	}
	return Array.fromIterable(seen)
}

it('gives the same slate from whichever side one comes', () => {
	const west = new Watershed(1655, Function.constant(1))
	const east = new Watershed(1655, Function.constant(1))
	const places = Array.makeBy(900, k => ({i: 690 + (k % 30) * 8, j: 20 + Math.floor(k / 30) * 8}))
	const there = Array.map(places, at => west.node(at.i, at.j))
	const back = Array.reverse(Array.map(Array.reverse(places), at => east.node(at.i, at.j)))
	assert.deepEqual(there, back)
	assert.isAbove(
		Array.countBy(places, at => climateAt(at.i * PITCH, at.j * PITCH, 1655).comb === 1),
		400
	)
})

it('lets a walker over every saddle it opens', () => {
	const seed = 777
	const land = new Country(Function.constant(1), seed).land(createTestLand())
	const grid = terrain(land, handlingOf({}).ground)
	const wind = windOf(seed)
	const lie = new Lie()
	const crossed = {n: 0}
	forRange(0, 400, k => {
		if (crossed.n === 2) return
		const at = {x: 90 + (k % 20) * 10, z: 600 + Math.floor(k / 20) * 10}
		lie.find(at.x, at.z, seed)
		if (lie.saddle > 5 || Math.abs(lie.behind) > 5) return
		if (climateAt(at.x, at.z, seed).comb < 1 || liftAt(at.x, at.z, seed) < 0.5) return
		const start = Array.flatMap(Array.range(0, 80), n =>
			Array.take(grid.floors(Math.floor(at.x * 2) + (n % 9) - 4, Math.floor(at.z * 2) + Math.floor(n / 9) - 4), 1)
		)
		const nth = lie.nth
		const reached = strolled(grid, start, p => {
			lie.find(p.x, p.z, seed)
			return lie.nth === nth && lie.saddle < 16 && Math.abs(lie.behind) < 36
		})
		const span = {far: 0, near: 0}
		for (const floor of reached) {
			const down = (floor.at.x - at.x) * wind.x + (floor.at.z - at.z) * wind.z
			span.far = larger(span.far, down)
			span.near = smaller(span.near, down)
		}
		assert.isBelow(span.near, -28)
		assert.isAbove(span.far, 28)
		crossed.n += 1
	})
	assert.strictEqual(crossed.n, 2)
})

it('clears a level floor between three fins, open on three sides', () => {
	const seed = 1655
	const country = new Country(Function.constant(1), seed)
	const bowl = Option.getOrThrow(new Errand(cirque(1, 0, seed)).value)
	const grid = terrain(country.land(createTestLand()), handlingOf({}).ground)
	const floors = Array.cartesianWith(Array.range(-23, 23), Array.range(-23, 23), (a, b) => ({a, b}))
	for (const one of Array.filter(floors, at => exactHypot(at.a, at.b) < 23)) {
		assert.closeTo(country.map.read(bowl.at.x + one.a, bowl.at.z + one.b, 'bed'), bowl.at.y, 0.5)
	}
	Array.forEach(bowl.fins, (fin, k) => {
		assert.isTrue(Number.between(fin.y - bowl.at.y, {maximum: 6.5, minimum: 4.5}))
		const other = bowl.fins[Number.increment(k) % 3] ?? fin
		const between = exactHypot(fin.x - other.x, fin.z - other.z)
		assert.isAbove(between - exactHypot(fin.half.x, fin.half.z) - exactHypot(other.half.x, other.half.z), 6)
	})
	const walked = strolled(
		grid,
		Array.take(grid.floors(Math.floor(bowl.at.x * 2), Math.floor(bowl.at.z * 2)), 1),
		p => exactHypot(p.x - bowl.at.x, p.z - bowl.at.z) < 38
	)
	for (const way of bowl.ways) {
		assert.isTrue(
			Array.some(walked, f => exactHypot(f.at.x - bowl.at.x - way.x * 35, f.at.z - bowl.at.z - way.z * 35) < 2),
			`way ${way.x} ${way.z}`
		)
	}
})
