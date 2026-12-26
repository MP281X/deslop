// Deterministic `?still` harness for screenshots, speed proofs, and automated browser checks.
import type {Play} from './play.ts'

import type {Room} from '#room/client.ts'
import type {Vec3} from '#rules/math.ts'

declare global {
	interface Window {
		signal?: {
			readonly clearView: () => void
			readonly draw: (dt?: number) => boolean
			readonly play: Play
			readonly resize: () => void
			readonly room: Room
			readonly run: (seconds: number) => void
			readonly setView: (pos: Vec3, aim: Vec3) => void
		}
	}
}

export function holdStill(room: Room, play: Play) {
	play.resize()
	play.draw(1 / 60)
	document.body.classList.add('on')
	window.signal = {
		clearView: () => {
			play.clearView()
		},
		draw: (dt = 1 / 60) => play.draw(dt),
		play,
		resize: () => {
			play.resize()
		},
		room,
		run: seconds => {
			play.run(seconds)
		},
		setView: (pos, aim) => {
			play.setView(pos, aim)
		}
	}
}
