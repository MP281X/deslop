import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Record} from 'effect'

import {Drapes} from './drapes.ts'
import {HERO_LOOK} from './looks.ts'

import {exactCos, exactSin, exactTan} from '#rules/exact.ts'
import {Game} from '#rules/game.ts'
import {ENEMY_KINDS} from '#rules/kinds.ts'
import {STEP_HEIGHT, ironRing} from '#rules/land.ts'
import {f32, forRange} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {ActorInput, FRIENDS, HZ, RINGS, RUN, Word} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'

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

function gap(points: ArrayLike<number>, a: number, b: number) {
	return Math.hypot(
		(points[a] ?? 0) - (points[b] ?? 0),
		(points[Number.increment(a)] ?? 0) - (points[Number.increment(b)] ?? 0),
		(points[a + 2] ?? 0) - (points[b + 2] ?? 0)
	)
}

function checkLinks(points: Float32Array, i: number) {
	const band = HERO_LOOK.bands[i]
	assert.isDefined(band)

	const count = Number.decrement(points.length / 3)
	const limit = Number.max(Option.isSome(band.to) ? gap(points, 0, count * 3) * 1.06 : 0, band.length * 1.04) / count
	forRange(0, count, j => {
		assert.isAtMost(gap(points, j * 3, j * 3 + 3), limit + 0.00001)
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
		const pose = drapes.show(shift, {calm: false})
		for (const entry of Record.toEntries(HERO_LOOK.cuts)) {
			const [name, cut] = entry
			const points = pose.cloth[name]
			assert.isDefined(points)
			forRange(cut.cols, cut.cols * cut.rows, i => {
				const j = i * 3
				const a = j - cut.cols * 3
				assert.isAtMost(gap(points, a, j), gap(cut.rest, a, j) * 1.04 + 0.00001)
				const b = i % cut.cols === Number.decrement(cut.cols) ? j - cut.cols * 3 + 3 : j + 3
				if (cut.closed || b > j) assert.isAtMost(gap(points, j, b), gap(cut.rest, j, b) * 1.25)
			})
		}
		Array.forEach(pose.ribbons, (ribbon, i) => {
			checkLinks(ribbon.points, i)
		})
	})
	assert.isAbove(peak.speed, 27)
})

function hill(x: number, z: number) {
	return Math.sin(z * 0.5) * 0.9 + Math.sin(x * 0.7 + z * 0.21) * 0.6
}

it('lays loose bands on the hills he runs over, never through them', () => {
	const game = new Game({...createTestLand(), floor: hill, ground: hill, near: () => []})
	game.join(0, Option.some({x: 0, y: hill(0, 0), yaw: 0, z: 0}))
	const hero = Option.getOrThrow(game.m.fighter(0))
	const drapes = new Drapes(hero)
	const input = new ActorInput()
	input.x = RUN / 2
	forRange(0, 3 * HZ, tick => {
		input.z = tick % 240 < 180 ? RUN : 0
		game.step([input])
		drapes.advance(1 / HZ, 1 / HZ, {pressure: 0.6, time: hero.time})
		for (const ribbon of drapes.show(new Vec(), {calm: false}).ribbons) {
			const points = ribbon.points
			forRange(1, points.length / 3, i => {
				assert.isAbove(f32(points, Number.increment(i * 3)), hill(f32(points, i * 3), f32(points, i * 3 + 2)) - 0.01)
			})
		}
	})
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
		slick: Function.constFalse,
		water: () => -Infinity
	}
	const shift = new Vec()
	for (const kindIdx of Array.range(0, Number.decrement(ENEMY_KINDS.length))) {
		const kind = ENEMY_KINDS[kindIdx] ?? ENEMY_KINDS[0]
		const game = new Game(land)
		game.m.manner = 'still'
		game.join(0, Option.some({x: 10, y: land.ground(10, 0), yaw: 0, z: 0}))
		game.join(FRIENDS, Option.some({x: 0, y: land.ground(0, 0), yaw: Math.PI, z: 0}), {ground: 0, kind: kindIdx})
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
			share: 1,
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
				for (const idx of Array.range(0, Number.decrement(points.length / 3))) {
					const j = idx * 3
					const clearance = (f32(points, Number.increment(j)) - f32(points, j + 2) * slopeTan) * cosSlope
					lowest.cloth = Number.min(lowest.cloth, clearance)
				}
			}
		})
		assert.isAtLeast(lowest.cloth, -0.02, `${kind.name} cloth clipped below 25-degree slope`)
	}
})
