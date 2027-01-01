import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Tuple, pipe} from 'effect'

import {HEARD} from './alarm.ts'
import {Country} from './country.ts'
import {exactHypot} from './exact.ts'
import {Game} from './game.ts'
import {forRange, lerp, smaller} from './math.ts'
import type {Flat} from './math.ts'
import {FRIENDS, HZ, makeInputs} from './wire.ts'

import {createTestLand} from '#test/land.ts'

const CELLS = Array.cartesianWith(Array.range(-8, 8), Array.range(-8, 8), (i, j) => ({i, j}))
const ASKED = makeInputs()

// Somebody a few steps from a lookout whom a patrol out of sight hears.
function meetLookout() {
	// Here the lookout and the patrol share the same open bank.
	const country = new Country(Function.constant(1), 116)
	const land = country.land(createTestLand())
	// The ground so many fortieths of the way from one to the other.
	function bed(from: Flat, to: Flat, k: number) {
		return country.map.read(lerp(from.x, to.x, k / 40), lerp(from.z, to.z, k / 40), 'bed')
	}
	const [post, patrol] = pipe(
		CELLS,
		Array.map(cell => country.field(cell.i, cell.j).fight),
		Array.getSomes,
		Array.filter(
			fight => fight.population.length === 1 && fight.population[0] === 'first' && Option.isNone(fight.site)
		),
		Array.findFirst(fight =>
			pipe(
				country.patrols(fight.at, HEARD),
				Array.findFirst(
					one =>
						exactHypot(one.at.x - fight.at.x, one.at.z - fight.at.z) > 60 &&
						// Nor may a wall stand between them.
						Array.every(
							Array.range(0, 39),
							k => Math.abs(bed(fight.at, one.at, Number.increment(k)) - bed(fight.at, one.at, k)) < 1.5
						)
				),
				Option.map(one => Tuple.make(fight, one))
			)
		),
		Option.getOrThrow
	)
	const game = new Game(land)
	const x = post.at.x + 12
	game.join(0, Option.some({x, y: land.floor(x, post.at.z, post.at.y + 6), yaw: 0, z: post.at.z}))
	return {
		game,
		// Seconds of it, with him unable to fall: how near the patrol comes to him, and whether the horn sounded.
		pass: (seconds: number, each: (tick: number) => void = Function.constVoid) => {
			const seen = {called: false, near: Infinity}
			forRange(0, seconds * HZ, tick => {
				game.step(
					ASKED,
					Option.some(event => (seen.called ||= event.n === 'horn'))
				)
				game.encounter()
				each(tick)
				const hero = Option.getOrThrow(game.m.fighter(0))
				hero.hp = hero.full
				forRange(FRIENDS, game.v.length, slot => {
					const foe = game.v[slot]
					if (foe?.on !== true || game.m.grounds[slot] !== patrol.key) return
					seen.near = smaller(seen.near, exactHypot(foe.x - hero.place.x, foe.z - hero.place.z))
				})
			})
			return seen
		}
	}
}

it('brings the patrol of the next road once a lookout has blown his horn', () => {
	const seen = meetLookout().pass(24)
	assert.isTrue(seen.called)
	assert.isBelow(seen.near, 12)
})

it('leaves them where they are when he is gone with his arm still up', () => {
	const met = meetLookout()
	const seen = met.pass(12, () => {
		forRange(FRIENDS, met.game.v.length, slot => {
			const act = Option.getOrUndefined(met.game.m.fighter(slot))?.act
			if (act?.name === 'horn' && act.t > Number.divideUnsafe(act.def.touch, 2)) met.game.leave(slot)
		})
	})
	assert.isFalse(seen.called)
	assert.strictEqual(seen.near, Infinity)
})
