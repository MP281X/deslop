import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Record} from 'effect'

import {Drapes} from './drapes.ts'
import {HERO_LOOK} from './looks.ts'

import {Game} from '#rules/game.ts'
import {createTestLand, ironRing} from '#rules/land.ts'
import {f32, forRange} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {ActorInput, HZ, RINGS, RUN, Word} from '#rules/wire.ts'

it('pins each seam to its drawn piece even when the solver skips a picture', () => {
	const game = new Game(createTestLand())
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const hero = Option.getOrThrow(game.m.fighter(0))
	const drapes = new Drapes(hero)
	const input = new ActorInput()
	input.z = RUN
	const shift = new Vec()
	const state = {max: -Infinity, min: Infinity, skipped: 0, time: hero.time}
	forRange(0, 180, i => {
		input.word = i === 60 ? Word.Jump : Word.None
		game.step([input])
		state.skipped +=
			drapes.advance(hero.time - state.time, 1 / HZ, {far: i >= 120, pressure: 0.5, time: hero.time}) === 0 ? 1 : 0
		state.time = hero.time
		const pose = drapes.show(shift.put(0.1 * Math.sin(i), 0.03, 0.07), {calm: false})
		for (const entry of Record.toEntries(HERO_LOOK.cuts)) {
			const [name, cut] = entry
			const points = pose.cloth[name]
			assert.isDefined(points)
			forRange(0, cut.cols * 3, index => {
				const row = cut.bone * 12 + (index % 3) * 4
				const start = index - (index % 3)
				const at = {value: f32(pose.pieces, row + 3)}
				for (const k of [0, 1, 2]) at.value += f32(pose.pieces, row + k) * (cut.rest[start + k] ?? 0)
				assert.closeTo(f32(points, index), at.value, 0.00001)
			})
			if (name === 'skirt') {
				const trail = f32(points, points.length - 3) - f32(points, 0)
				state.min = Number.min(state.min, trail)
				state.max = Number.max(state.max, trail)
			}
		}
	})
	assert.isAbove(state.skipped, 0)
	assert.isAbove(state.max - state.min, 0.02)
})

function checkLinks(points: Float32Array, i: number) {
	const band = HERO_LOOK.bands[i]
	assert.isDefined(band)

	function gap(a: number, b: number) {
		return Math.hypot(
			f32(points, a) - f32(points, b),
			f32(points, Number.increment(a)) - f32(points, Number.increment(b)),
			f32(points, a + 2) - f32(points, b + 2)
		)
	}
	const count = Number.decrement(points.length / 3)
	const limit = Number.max(Option.isSome(band.to) ? gap(0, count * 3) * 1.06 : 0, band.length * 1.04) / count
	forRange(0, count, j => {
		assert.isAtMost(gap(j * 3, j * 3 + 3), limit + 0.00001)
	})
}

it('bounds each drawn link at sprint and hook speeds, even with skipped cloth steps', () => {
	const game = new Game({
		...createTestLand(),
		floor: Function.constant(0),
		ground: Function.constant(0),
		near: () => [],
		rings: [ironRing([0, 1.45, 37], [0, 0, 38])]
	})
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const hero = Option.getOrThrow(game.m.fighter(0))
	const drapes = new Drapes(hero)
	const input = new ActorInput()
	const shift = new Vec()
	input.z = RUN
	const peak = {speed: 0}
	forRange(0, 240, tick => {
		input.word = tick === 55 ? Word.Jump : Word.None
		if (tick === 90) input.word = Word.Hook
		input.who = RINGS
		game.step([input])
		peak.speed = Number.max(peak.speed, hero.velocity.length())
		drapes.advance(1 / HZ, 1 / HZ, {far: true, pressure: 1, time: hero.time})
		Array.forEach(drapes.show(shift, {calm: false}).ribbons, (ribbon, i) => {
			checkLinks(ribbon.points, i)
		})
	})
	assert.isAbove(peak.speed, 27)
})
