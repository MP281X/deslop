// The page at `?still`: no network and no clock, for tests and pictures. In the console `ride.run(seconds)` rides on by itself and `ride.draw()` shows it; the same seconds are always the same ride.
import {Array} from 'effect'

import type {Play} from './play.ts'
import type {World} from './world.ts'

import {clamp} from '#rig/space.ts'
import type {Room} from '#room/client.ts'

const FRAMES = 60

declare global {
	interface Window {
		ride: {readonly draw: (dt?: number) => boolean; readonly room: Room; readonly run: (seconds: number) => void}
	}
}

// The computer's thumb, as if it were yours: it never leaves the glass, and leans towards the heart.
export function lead(world: World) {
	const giant = world.giants.next(world.mine.rider.s + 6)
	if (world.isDemo) world.press()
	world.mine.drive.steer({
		aim: clamp((giant.target(world.mine.rider, world.mine.home) - world.mine.rider.x) / 9, -1, 1),
		hold: world.holds(world.mine)
	})
}

export function holdStill(room: Room, play: Play) {
	const world: World = room.world
	window.ride = {
		draw: (dt = 0) => play.draw(dt),
		room,
		run: (seconds: number) => {
			for (const _ of Array.range(1, seconds * FRAMES)) {
				lead(world)
				world.step(1 / FRAMES)
				play.camera.step(world, 1 / FRAMES)
				world.show(play.camera.eye, play.camera.origin, 1 / FRAMES)
			}
		}
	}
}
