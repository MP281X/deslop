import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Record} from 'effect'

import {Drapes} from './drapes.ts'
import {FOE_LOOK, HERO_LOOK} from './looks.ts'

import {exactCos, exactSin, exactTan} from '#rules/exact.ts'
import {Game} from '#rules/game.ts'
import {ENEMY_KINDS} from '#rules/kinds.ts'
import {STEP_HEIGHT} from '#rules/land.ts'
import {f32, forRange} from '#rules/math.ts'
import {makePost} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'
import {ActorInput, FRIENDS, HZ, RUN, Word} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'
import {holdBy, standing} from '#test/rope.ts'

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
				const axis = index % 3
				const nth = Math.floor(index / 3)
				const row = cut.bone * 12 + axis * 4
				const at = {value: f32(pose.pieces, row + 3)}
				for (const k of [0, 1, 2]) at.value += f32(pose.pieces, row + k) * (cut.rest[nth * 3 + k] ?? 0)
				assert.closeTo(f32(points, nth * 4 + axis), at.value, 0.00001)
			})
			if (name === 'skirt') {
				const trail = f32(points, points.length - 4) - f32(points, 0)
				state.min = Number.min(state.min, trail)
				state.max = Number.max(state.max, trail)
			}
		}
	})
	assert.isAbove(state.skipped, 0)
	assert.isAbove(state.max - state.min, 0.02)
})

// Between two points, of three numbers each at rest and four as drawn.
function gap(points: ArrayLike<number>, a: number, b: number, stride = 4) {
	return Math.hypot(...Array.map([0, 1, 2], k => (points[a * stride + k] ?? 0) - (points[b * stride + k] ?? 0)))
}

function checkLinks(points: Float32Array, i: number) {
	const band = FOE_LOOK.bands[i]
	assert.isDefined(band)

	const count = Number.decrement(points.length / 4)
	const limit = Number.max(Option.isSome(band.to) ? gap(points, 0, count) * 1.06 : 0, band.length * 1.04) / count
	forRange(0, count, j => {
		assert.isAtMost(gap(points, j, Number.increment(j)), limit + 0.00001)
	})
}

it('bounds each drawn link at sprint and hook speeds, even with skipped cloth steps', () => {
	const game = new Game({
		...createTestLand(),
		ground: Function.constant(0),
		...standing([makePost({name: 'oak', r: 0.3, x: 2, y0: 0, y1: 9, z: 22})])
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
		if (tick === 140) input.word = Word.Loose
		if (tick === 70) {
			input.word = Word.Bite
			input.who = Option.getOrThrow(holdBy(game, 0, new Vec(2, 7.5, 22), 3))
		}
		game.step([input])
		peak.speed = Number.max(peak.speed, hero.velocity.length())
		drapes.advance(1 / HZ, 1 / HZ, {far: true, pressure: 1, time: hero.time})
		const pose = drapes.show(shift, {calm: false})
		for (const entry of Record.toEntries(HERO_LOOK.cuts)) {
			const [name, cut] = entry
			const points = pose.cloth[name]
			assert.isDefined(points)
			forRange(cut.cols, cut.cols * cut.rows, i => {
				const above = i - cut.cols
				assert.isAtMost(gap(points, above, i), gap(cut.rest, above, i, 3) * 1.04 + 0.00001)
				const beside = i % cut.cols === Number.decrement(cut.cols) ? Number.increment(above) : Number.increment(i)
				if (cut.closed || beside > i) assert.isAtMost(gap(points, i, beside), gap(cut.rest, i, beside, 3) * 1.25)
			})
		}
	})
	assert.isAbove(peak.speed, 12)
})

function hill(x: number, z: number) {
	return Math.sin(z * 0.5) * 0.9 + Math.sin(x * 0.7 + z * 0.21) * 0.6
}

it("lays an enemy's loose bands on the hills it runs over, never through them nor longer than they are", () => {
	const game = new Game({...createTestLand(), floor: hill, ground: hill, near: () => []})
	game.join(0, Option.some({x: 0, y: hill(0, 0), yaw: 0, z: 0}))
	game.join(FRIENDS, Option.some({x: 0, y: hill(0, -3), yaw: 0, z: -3}), {ground: 0, kind: 0, nth: 0})
	const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
	const drapes = new Drapes(foe)
	const input = new ActorInput()
	const far = {most: 0}
	input.x = RUN / 4
	forRange(0, 3 * HZ, () => {
		input.z = RUN / 2
		game.step([input])
		drapes.advance(1 / HZ, 1 / HZ, {pressure: 0.6, time: foe.time})
		far.most = Number.max(far.most, Math.hypot(foe.place.x, foe.place.z + 3))
		const pose = drapes.show(new Vec(), {calm: false})
		Array.forEach(pose.bands, checkLinks)
		for (const points of pose.bands) {
			forRange(1, points.length / 4, i => {
				assert.isAbove(f32(points, Number.increment(i * 4)), hill(f32(points, i * 4), f32(points, i * 4 + 2)) - 0.01)
			})
		}
	})
	assert.isAbove(far.most, 3)
})

it('keeps dying enemy cloth and paper grounded on a 25-degree slope', () => {
	const slopeTan = exactTan((25 * Math.PI) / 180)
	const cosSlope = exactCos((25 * Math.PI) / 180)
	function slopeHeight(_x: number, z: number) {
		return z * slopeTan
	}
	const land = {
		...createTestLand(),
		floor: (x: number, z: number, y: number) => {
			const base = slopeHeight(x, z)
			return base > y + STEP_HEIGHT ? Infinity : base
		},
		ground: slopeHeight,
		near: () => [],
		water: () => -Infinity
	}
	const shift = new Vec()
	for (const kindIdx of Array.range(0, Number.decrement(ENEMY_KINDS.length))) {
		const kind = ENEMY_KINDS[kindIdx] ?? ENEMY_KINDS[0]
		const game = new Game(land)
		game.m.manner = 'still'
		game.join(0, Option.some({x: 10, y: land.ground(10, 0), yaw: 0, z: 0}))
		game.join(FRIENDS, Option.some({x: 0, y: land.ground(0, 0), yaw: Math.PI, z: 0}), {
			ground: 0,
			kind: kindIdx,
			nth: 0
		})
		const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
		const drapes = new Drapes(foe)
		const input = new ActorInput()
		forRange(0, 30, () => {
			game.step([input])
			drapes.advance(1 / HZ, 1 / HZ, {pressure: 0.2, time: foe.time})
		})
		foe.hp = 0
		foe.suffer({
			as: Option.none(),
			dir: new Vec(exactSin(Math.PI), 0, exactCos(Math.PI)),
			height: 0.6,
			power: 4.5,
			side: 1,
			up: 0,
			wear: 30
		})
		const lowest = {cloth: Infinity}
		forRange(0, Number.round(1.8 * HZ, 0), () => {
			game.step([input])
			drapes.advance(1 / HZ, 1 / HZ, {pressure: 0.2, time: foe.time})
			const pose = drapes.show(shift, {calm: false})
			for (const points of Record.values(pose.cloth)) {
				for (const idx of Array.range(0, Number.decrement(points.length / 4))) {
					const j = idx * 4
					const clearance = (f32(points, Number.increment(j)) - f32(points, j + 2) * slopeTan) * cosSlope
					lowest.cloth = Number.min(lowest.cloth, clearance)
				}
			}
		})
		assert.isAtLeast(lowest.cloth, -0.02, `${kind.name} cloth clipped below 25-degree slope`)
	}
})
