import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import type {Field} from './field.ts'
import {Game} from './game.ts'
import {gripOn} from './land.ts'
import {forRange} from './math.ts'
import {Cut, Way} from './solid.ts'
import {FIELD} from './survey.ts'
import {Vec} from './vector.ts'
import {ActorInput, RINGS, Word} from './wire.ts'

import {createTestLand} from '#test/land.ts'

// The hold on the lip of an overhang, and the stone it is on.
function overhang(field: Field) {
	return Array.findFirst(field.holds, ring =>
		pipe(
			field.cliffs,
			Array.findFirst(
				rock =>
					rock.solid.name === 'cantilever' &&
					rock.solid.covers(ring.to.x, ring.to.z) &&
					gripOn(rock.solid, ring.out).distance(ring.at) < 1e-6
			),
			Option.map(cap => ({cap, ring}))
		)
	)
}

it('matches broken rock rims, open undersides, landing heights and road clearance', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const way = new Way()
	const cut = new Cut()
	const counts = {caps: 0, overhangs: 0}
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
			Option.map(overhang(field), lip => {
				assert.closeTo(land.floor(lip.ring.to.x, lip.ring.to.z, lip.ring.to.y), lip.ring.to.y, 0.001)
				assert.closeTo(lip.cap.solid.away(lip.ring.at.x, lip.ring.at.z, way).d, 0.03, 1e-6)
				assert.closeTo(lip.ring.at.y, lip.ring.to.y - 0.2, 1e-6)
				assert.isBelow(land.ground(lip.ring.at.x, lip.ring.at.z), lip.ring.at.y)
				counts.caps += 1
			})
		})
	}
	assert.isAbove(counts.caps, 20)
	assert.isAbove(counts.overhangs, 50)
})

it('lands a networked throw on the lip of a highland overhang', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const ring = Option.getOrThrow(
		Array.findFirst(Array.range(0, 255), k => overhang(country.field((k % 16) - 12, Math.floor(k / 16) - 12)))
	).ring
	const start = new Vec().sum(ring.to, ring.out, 5)
	const game = new Game(land)
	assert.isTrue(game.join(0, Option.some({x: start.x, y: land.floor(start.x, start.z, Infinity), yaw: 0, z: start.z})))
	const target = Option.getOrThrow(Array.findFirst(country.ringsNear(start.x, start.z), entry => entry.ring === ring))
	const ask = new ActorInput()
	ask.who = RINGS + target.nth
	ask.word = Word.Hook
	const decoded = new ActorInput()
	decoded.ask(ask.gesture)
	game.step([decoded])
	const hero = Option.getOrThrow(game.m.fighter(0))
	assert.isTrue(hero.hook.fixed)
	forRange(0, 180, () => {
		if (hero.hook.fixed) game.step([])
	})
	assert.isFalse(hero.hook.fixed)
	assert.isBelow(hero.place.distance(ring.to), 0.05)
})

it('faces a district within 65 m and gives every watch marker a guard', () => {
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		forRange(0, 8, k => {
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
		const homes = Array.flatMap(Array.range(0, 224), k => {
			const field = country.field((k % 15) - 7, Math.floor(k / 15) - 7)
			if (Array.some(field.features, p => p.solid.name === 'stele')) assert.isTrue(Option.isSome(field.fight))
			return Option.toArray(Option.map(field.fight, Struct.get('at')))
		})
		const distances = pipe(
			homes,
			Array.map(a =>
				Array.reduce(homes, Infinity, (d, b) => (a === b ? d : Number.min(d, exactHypot(a.x - b.x, a.z - b.z))))
			),
			Array.sort(Number.Order)
		)
		assert.isAbove(distances.length, 60)
		assert.isTrue(Number.between(distances[Math.floor(distances.length * 0.5)] ?? 0, {maximum: 65, minimum: 36}))
		assert.isAtMost(distances[Math.floor(distances.length * 0.95)] ?? Infinity, 65)
	}
})
