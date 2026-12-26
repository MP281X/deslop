// The canvas, renderer, scene and camera of one open world. Another world gets fresh ones, so nothing of the last one stays on the graphics chip.
import {Effect} from 'effect'

import {PerspectiveCamera, Scene, WebGLRenderer} from 'three'

import type {Stage} from './drawing.ts'

import type {Place} from '#rules/place.ts'

// The last picture of a world stays until the next one has its first. Taken right after it was drawn, while the chip still has it.
export function keepStill(stage: Stage) {
	const still = document.createElement('canvas')
	still.width = stage.canvas.width
	still.height = stage.canvas.height
	still.getContext('2d')?.drawImage(stage.canvas, 0, 0)
	still.classList.add('still')
	stage.canvas.before(still)
}

export function openStage(screen: HTMLElement, place: Place) {
	return Effect.acquireRelease(
		Effect.sync(() => {
			const canvas = document.createElement('canvas')
			screen.prepend(canvas)
			const renderer = new WebGLRenderer({alpha: false, antialias: true, canvas})
			renderer.debug.checkShaderErrors = false
			return {
				camera: new PerspectiveCamera(59, 1.5, 0.075, 750),
				canvas,
				place,
				renderer,
				scene: new Scene()
			} satisfies Stage
		}),
		stage =>
			Effect.sync(() => {
				stage.canvas.remove()
				stage.renderer.dispose()
				stage.renderer.forceContextLoss()
			})
	)
}
