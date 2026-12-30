import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Struct} from 'effect'

import {Country} from './country.ts'
import {Game} from './game.ts'
import {STEP_HEIGHT, createTestLand} from './land.ts'
import {forRange} from './math.ts'
import {Cut} from './solid.ts'
import {Vec} from './vector.ts'
import {ActorInput, RUN} from './wire.ts'

it('finds distinct supported, clear starts across watersheds', () => {
	for (const seed of [1655, 42_046, 777]) {
		const land = new Country(Function.constant(1), seed).land(createTestLand())
		const game = new Game(land)
		forRange(0, 10, slot => {
			assert.isTrue(game.arrive(slot, slot + 12))
			const who = game.v[slot]
			assert.isDefined(who)

			assert.isAbove(who.y, land.water(who.x, who.z))
			assert.closeTo(who.y, land.floor(who.x, who.z, Infinity), 0.001)
			assert.isEmpty(land.near(who.x, who.z, 1.8))
			assert.isFalse(Array.some(game.v, (other, n) => n < slot && other.x === who.x && other.z === who.z))
		})
	}
})

it('regenerates the same terrain, encounter homes and solid bounds after eviction', () => {
	const a = new Country(Function.constant(1))
	const b = new Country(Function.constant(1))
	const i = 47_093
	const j = -28_712
	const sample = a.map.node(i, j)
	const field = a.field(i, j)
	a.map.node(i + 65_536, j)
	a.field(i + 1024, j)
	assert.notStrictEqual(a.map.node(i, j), sample)
	assert.deepEqual(a.map.node(i, j), b.map.node(i, j))
	assert.notStrictEqual(a.field(i, j), field)
	function shape(c: Country) {
		return Array.map(c.field(i, j).features, f => [f.solid.name, f.solid.centre, f.solid.y1])
	}
	assert.deepEqual(shape(a), shape(b))
	const count = {n: 0}
	forRange(i, i + 24, k => {
		a.watch(k * 40, j * 40, (fight, key) => {
			count.n = Number.increment(count.n)
			assert.deepEqual(b.fight(key), fight)
		})
	})
	assert.isAbove(count.n, 0)
})

it('runs over the meadow seam in both directions', () => {
	const land = new Country(Function.constant(1)).land({
		...createTestLand(),
		floor: Function.constant(1),
		ground: Function.constant(1),
		near: () => []
	})
	const game = new Game(land)
	const go = new ActorInput()
	assert.isTrue(game.join(0, Option.some({x: -2, y: land.ground(-2, 24), yaw: Math.PI, z: 24})))
	const me = game.v[0]
	assert.isDefined(me)
	go.z = -RUN
	forRange(0, 105, () => game.step([go]))
	assert.isBelow(me.z, 19)
	go.z = RUN
	forRange(0, 160, () => game.step([go]))
	assert.isAbove(me.z, 21)
})

it('builds continuous dry treads across the channel in either direction', () => {
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		const crossings = {count: 0}
		for (const i of Array.range(-6, 5)) {
			forRange(-6, 6, j => {
				const treads = Array.filter(
					country.field(i, j).features,
					f => f.solid.name === 'timber' || f.solid.name === 'causeway'
				)
				if (Array.isArrayEmpty(treads)) return
				crossings.count += 1
				Array.forEach(treads, (tread, k) => {
					assert.isAbove(tread.solid.y1, land.water(tread.solid.centre.x, tread.solid.centre.z))
					for (const corner of tread.solid.outline) {
						assert.isAbove(tread.solid.y1, land.ground(corner.x, corner.z))
						assert.isAbove(tread.solid.y1, land.water(corner.x, corner.z))
					}
					const previous = treads[Number.decrement(k)]?.solid.y1 ?? tread.solid.y1
					assert.isAtMost(Math.abs(tread.solid.y1 - previous), STEP_HEIGHT)
					assert.strictEqual(land.floor(tread.solid.centre.x, tread.solid.centre.z, previous), tread.solid.y1)
				})
			})
		}
		assert.isAbove(crossings.count, 0)
	}
})

it('joins each pair of neighbouring posts above the deck with a non-walkable rail', () => {
	const country = new Country(Function.constant(1))
	for (const cell of [
		[-12, -46],
		[14, -16],
		[15, 9]
	] as const) {
		const parts = Array.map(country.field(cell[0], cell[1]).features, Struct.get('solid'))
		const posts = Array.filter(parts, part => part.name === 'pier')
		const rails = Array.filter(parts, part => part.name === 'rail')
		assert.isAtLeast(posts.length, 6)
		assert.lengthOf(rails, posts.length - 2)
		Array.forEach(rails, (beam, index) => {
			assert.isFalse(beam.stand)
			const [along, up, across] = beam.axes
			assert.closeTo(along.dot(up), 0, 1e-9)
			for (const sign of [-1, 1]) {
				const post = posts[sign < 0 ? index : index + 2]
				assert.isDefined(post)
				const tip = new Vec().sum(beam.centre, along, sign * beam.half.x)
				assert.closeTo(tip.x, post.centre.x, 1e-8)
				assert.closeTo(tip.z, post.centre.z, 1e-8)
				assert.closeTo(tip.y, post.y1 - 0.145, 1e-8)
			}
			const from = new Vec().sum(beam.centre, across, -1)
			const to = new Vec().sum(beam.centre, across, 1)
			assert.isTrue(new Cut().through(beam, from, to))
			assert.isFalse(new Cut().through(beam, from.add(up, 0.1), to.add(up, 0.1)))
		})
	}
})
