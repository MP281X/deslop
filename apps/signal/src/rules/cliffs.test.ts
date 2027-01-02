import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import {Game} from './game.ts'
import {forRange} from './math.ts'
import {Cut, Way} from './solid.ts'
import {FIELD} from './survey.ts'
import {Vec} from './vector.ts'
import {ActorInput, Word} from './wire.ts'

import {createTestLand} from '#test/land.ts'
import {holdBy} from '#test/rope.ts'

it('matches broken rock rims, open undersides, landing heights and road clearance', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const way = new Way()
	const cut = new Cut()
	const counts = {overhangs: 0}
	for (const i of Array.range(-5, 4)) {
		forRange(-5, 5, j => {
			const field = country.field(i, j)
			for (const piece of field.cliffs) {
				assert.isTrue(piece.solid.covers(piece.solid.centre.x, piece.solid.centre.z))
				assert.isAtLeast(piece.solid.x0, i * FIELD - 0.001)
				assert.isAtMost(piece.solid.x1, Number.increment(i) * FIELD + 0.001)
				assert.isAtLeast(piece.solid.z0, j * FIELD - 0.001)
				assert.isAtMost(piece.solid.z1, Number.increment(j) * FIELD + 0.001)
				for (const leg of field.roads) {
					assert.isFalse(
						cut.through(
							piece.solid,
							new Vec(leg.x, piece.solid.centre.y, leg.z),
							new Vec(leg.x + leg.dx, piece.solid.centre.y, leg.z + leg.dz),
							1.4
						)
					)
				}
				for (const edge of piece.solid.outline) {
					assert.closeTo(piece.solid.gap(edge.x, piece.solid.centre.y, edge.z, way).d, 0, 0.001)
				}
				counts.overhangs += Array.countBy(
					piece.solid.outline,
					edge =>
						piece.solid.name === 'cantilever' &&
						land.ground(edge.x, edge.z) + 2 < piece.solid.y0 &&
						land.roof(edge.x, edge.z, piece.solid.y0 - 2) === piece.solid.y0
				)
			}
		})
	}
	assert.isAbove(counts.overhangs, 50)
})

it('swings him from the lip of a highland overhang', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	// The first one he can throw at from five metres before it.
	const caught = pipe(
		Array.range(0, 255),
		Array.flatMap(k => country.field((k % 16) - 12, Math.floor(k / 16) - 12).cliffs),
		Array.filter(rock => rock.solid.name === 'cantilever'),
		Array.flatMap(rock =>
			Array.map(rock.solid.outline, edge => ({
				at: new Vec(edge.x, rock.solid.y1, edge.z),
				x: edge.x + edge.nx * 5,
				z: edge.z + edge.nz * 5
			}))
		),
		Array.findFirst(lip => {
			const game = new Game(land)
			const start = {x: lip.x, y: land.floor(lip.x, lip.z, Infinity), yaw: 0, z: lip.z}
			if (!game.join(0, Option.some(start))) return Option.none()
			return Option.map(holdBy(game, 0, lip.at, 1.5), code => ({code, game}))
		}),
		Option.getOrThrow
	)
	const ask = new ActorInput()
	ask.who = caught.code
	ask.word = Word.Bite
	const decoded = new ActorInput()
	decoded.ask(ask.gesture)
	caught.game.step([decoded])
	forRange(0, 30, () => {
		caught.game.step([])
	})
	assert.isTrue(Option.getOrThrow(caught.game.m.fighter(0)).hook.swings)
})

it('faces a district within 65 m and gives every watch marker a guard', () => {
	for (const seed of [1655, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		forRange(0, 4, k => {
			const game = new Game(land)
			assert.isTrue(game.arrive(0, seed + k))
			const who = game.v[0]
			assert.isDefined(who)
			const focus = {seen: false}
			country.nearby(who.x, who.z, 65, site => {
				if (Math.abs(who.yaw - exactAtan2(site.x - who.x, site.z - who.z)) < 0.001) focus.seen = true
			})
			assert.isTrue(focus.seen)
		})
		// Measure the same eleven by eleven fields, but let the nearest
		// neighbour live beyond the sample. Two more fields cover 65 m.
		const homes = Array.flatMap(Array.range(0, 224), k => {
			const field = country.field((k % 15) - 7, Math.floor(k / 15) - 7)
			if (Array.some(field.features, p => p.solid.name === 'stele')) assert.isTrue(Option.isSome(field.fight))
			return Option.toArray(
				Option.map(field.fight, fight => ({...fight.at, inside: Math.abs(field.i) <= 5 && Math.abs(field.j) <= 5}))
			)
		})
		const distances = pipe(
			homes,
			Array.filter(Struct.get('inside')),
			Array.map(a =>
				Array.reduce(homes, Infinity, (d, b) => (a === b ? d : Number.min(d, exactHypot(a.x - b.x, a.z - b.z))))
			),
			Array.sort(Number.Order)
		)
		assert.isAbove(distances.length, 32)
		assert.isTrue(Number.between(distances[Math.floor(distances.length * 0.5)] ?? 0, {maximum: 65, minimum: 36}))
		assert.isAtMost(distances[Math.floor(distances.length * 0.95)] ?? Infinity, 65)
	}
})
