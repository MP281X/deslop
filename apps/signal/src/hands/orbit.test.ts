import {assert, it} from '@effect/vitest'

import {Number, Option} from 'effect'

import {Camera} from './camera.ts'
import {bearing} from './framing.ts'
import {Touch} from './touch.ts'

import {Game} from '#rules/game.ts'
import {RAD, forRange} from '#rules/math.ts'
import {FRIENDS, HZ} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'

it('takes direction from the landing point, not the changing reach of the thumb', () => {
	for (const x of [140, 38]) {
		for (const sign of [-1, 1]) {
			const touch = new Touch()
			touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
			const center = {id: 1, x, y: 470}
			touch.down({...center, at: 0, still: false})
			forRange(0, 145, i => {
				const angle = (sign * i * Math.PI) / 36
				const sweep = i <= 72 ? 100 : 75 + 32 * Math.cos(angle * 4)
				const radius = x === 38 ? 35 : sweep
				const at = 50 + (i * 1000) / HZ
				touch.move({at, id: 1, x: x + Math.sin(angle) * radius, y: 470 - Math.cos(angle) * radius})
				touch.tick(at)
				const error = bearing(Math.atan2(touch.stick.x, touch.stick.y) - angle)
				assert.isBelow(Math.abs(error), 5 * RAD)
				if (x === 140 && i <= 72) assert.isAbove(Math.hypot(touch.stick.x, touch.stick.y), 1.1)
			})
			touch.move({...center, at: 1260})
			touch.tick(1260)
			assert.strictEqual(Math.hypot(touch.stick.x, touch.stick.y), 0)
		}
	}
})

it('follows across the angle seam, yields until release and lets go on unlock', () => {
	const land = {...createTestLand(), near: () => []}
	const game = new Game(land)
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 7}))
	const me = Option.getOrThrow(game.m.fighter(0))
	const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
	const player = {foe: (slot: number) => game.m.fighter(slot), land, me, untilRise: Infinity}
	const camera = new Camera(land)
	const track = camera.track
	function picture(
		angle: number,
		input: {readonly held?: boolean; readonly toggle?: boolean; readonly x?: number} = {}
	) {
		foe.place.put(7 * Math.sin(angle), 0, 7 * Math.cos(angle))
		foe.rig.chest.at.put(foe.place.x, 1.3, foe.place.z)
		track.turn({held: input.held === true, toggle: input.toggle === true, wheel: 0, x: input.x ?? 0, y: 0})
		track.choose(player, 1 / HZ)
		const before: number = track.yaw
		camera.step(1 / HZ, Option.some(player), {aspect: 466 / 678, calm: false, standing: []})
		assert.isBelow(Math.abs(bearing(track.yaw - before)), 4 * RAD)
	}
	picture(0)
	picture(0, {toggle: true})
	forRange(0, 480, i => {
		const angle = i / HZ
		picture(angle)
		assert.isTrue(camera.view.seen(foe.rig.chest.at))
		assert.isBelow(Math.abs(bearing(track.yaw - angle)), 10 * RAD)
	})
	picture(4, {held: true, x: 150})
	const manual: number = track.yaw
	forRange(0, 180, i => picture(4 + i / HZ, {held: true}))
	assert.strictEqual(track.yaw, manual)
	forRange(0, 120, () => picture(5.5))
	assert.isBelow(Math.abs(bearing(track.yaw - 5.5)), 3 * RAD)
	picture(5.5, {toggle: true})
	const free: number = track.yaw
	forRange(0, 120, () => picture(6))
	assert.strictEqual(track.yaw, free)
	assert.strictEqual(track.slot, -1)
})

it('goes on to the next one after him once whom he was locked to has fallen', () => {
	const land = {...createTestLand(), near: () => []}
	const game = new Game(land)
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 3}))
	const second = Number.increment(FRIENDS)
	game.join(second, Option.some({x: 2, y: 0, yaw: Math.PI, z: 5}))
	const me = Option.getOrThrow(game.m.fighter(0))
	const first = Option.getOrThrow(game.m.fighter(FRIENDS))
	const next = Option.getOrThrow(game.m.fighter(second))
	const player = {foe: (slot: number) => game.m.fighter(slot), land, me, untilRise: Infinity}
	const camera = new Camera(land)
	function pictures(count: number, input: {readonly toggle?: boolean} = {}) {
		forRange(0, count, nth => {
			camera.track.turn({toggle: input.toggle === true && nth === 0, wheel: 0, x: 0, y: 0})
			camera.track.choose(player, 1 / HZ)
			camera.step(1 / HZ, Option.some(player), {aspect: 466 / 678, calm: false, standing: []})
		})
		return camera.track.slot
	}
	pictures(1)
	assert.strictEqual(pictures(20, {toggle: true}), FRIENDS)
	next.foe = me
	first.dead = true
	assert.strictEqual(pictures(HZ * 0.4), -1)
	assert.strictEqual(pictures(HZ * 0.2), second)
	next.dead = true
	assert.strictEqual(pictures(HZ), -1)
})

it('keeps the stop and reverse reachable after a sprint regrip near the glass edge', () => {
	const touch = new Touch()
	touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
	touch.down({at: 0, id: 1, still: false, x: 16, y: 510})
	touch.move({at: 100, id: 1, x: 126, y: 510})
	touch.tick(100)
	touch.up({at: 155, id: 1, x: 126, y: 510}, 'released')
	touch.down({at: 255, id: 2, still: false, x: 101, y: 510})
	touch.tick(255)
	assert.isAbove(touch.stick.x, 1.1)
	touch.move({at: 350, id: 2, x: 16, y: 510})
	touch.tick(350)
	assert.strictEqual(touch.stick.x, 0)
	touch.move({at: 400, id: 2, x: 0, y: 510})
	touch.tick(400)
	assert.isBelow(touch.stick.x, 0)
})
