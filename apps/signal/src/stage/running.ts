// Everything the moving player needs after the first view of the lagoon.
import {Effect} from 'effect'

import {Actors} from './actors.ts'

import {Camera} from '#hands/camera.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import {Sheet} from '#menu/sheet.ts'
import type {Engine} from '#render/engine.ts'
import type {Land} from '#rules/land.ts'

export const running = Effect.fn('Stage.running')(function* (options: {
	readonly canvas: HTMLCanvasElement
	readonly engine: Engine
	readonly land: Land
	readonly rename: (name: string) => void
	readonly run: (effect: Effect.Effect<void>) => void
	readonly screen: HTMLElement
}) {
	const hands = new Hands({
		canvas: options.canvas,
		run: options.run,
		screen: options.screen,
		signal: yield* Effect.abortSignal
	})
	const camera = new Camera(options.land)
	camera.reset(options.land.start.hero, {shoulder: true})
	const brushes = yield* makeBrushes(options.engine.device, options.engine.glass)
	return {
		actors: new Actors(options.engine.cast),
		brushes,
		camera,
		hands,
		sheet: new Sheet(options.canvas, yield* Effect.abortSignal, {
			release: () => {
				hands.release()
			},
			rename: options.rename
		})
	}
})
