import {assert, describe, it} from '@effect/vitest'

import {Array} from 'effect'

import {brush} from './brush.ts'
import {thumb} from './drive.ts'
import type {Steering} from './drive.ts'

import {Rider} from '#game/rider.ts'
import {Ground} from '#land/ground.ts'
import {LAND} from '#land/list.ts'

const FRAMES = 60

// High in the air, with the thumb down for so long and moving so fast from its first moment, in pixels a second. Then a second without it.
function flown(steering: Steering, held: number, pace: number) {
	const rider = new Rider(0, 0, 400)
	const drive = steering.drive(rider, new Ground([LAND[0]]))
	rider.air = true
	drive.press(190, 190)
	for (const frame of Array.range(1, held * FRAMES)) {
		if (pace !== 0) drive.slide((frame / FRAMES) * pace, 0, frame / FRAMES)
		drive.step(1 / FRAMES)
	}
	drive.lift(held)
	const left = {x: rider.x, y: rider.y}
	for (const _ of Array.range(1, FRAMES)) {
		drive.rest(-rider.x)
		drive.step(1 / FRAMES)
	}
	return {after: rider.x, x: left.x, y: left.y}
}

describe('a thumb in the air', () => {
	it('dives as today while it rests, however short', () => {
		for (const held of [0.05, 0.1, 0.5]) {
			assert.strictEqual(flown(brush, held, 0).y, flown(thumb, held, 0).y)
		}
	})

	it('steers without diving while it moves, and stays where it brought you', () => {
		const moved = flown(brush, 0.4, 200)
		assert.isAbove(moved.y, flown(thumb, 0.4, 0).y + 5)
		assert.isAbove(moved.after, 10)
		assert.isAtLeast(moved.after, moved.x)
	})

	it('brings a tap that rolls a little no further than it rolled', () => {
		assert.isBelow(flown(brush, 0.1, 100).after, 2)
	})

	it('comes back with the thumb, also beside the edge of the glass', () => {
		const rider = new Rider(0, 0, 400)
		const drive = brush.drive(rider, new Ground([LAND[0]]))
		rider.air = true
		drive.press(330, 50)
		for (const frame of Array.range(1, FRAMES * 2)) {
			drive.slide(frame > FRAMES ? 0 : 30 * Math.sin((frame / FRAMES) * Math.PI), 0, frame / FRAMES)
			drive.step(1 / FRAMES)
		}
		assert.closeTo(rider.x, 0, 0.1)
	})

	it('never leaves the valley', () => {
		for (const pace of [-900, 900]) assert.isBelow(Math.abs(flown(brush, 0.4, pace).after), 20)
	})
})
