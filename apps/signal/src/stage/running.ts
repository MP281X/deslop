// Everything the moving player needs after the first view of the street.
import {Effect, Fiber} from 'effect'

import {Actors} from './actors.ts'
import {playerOf} from './player.ts'

import {Camera} from '#hands/camera.ts'
import {CityView} from '#hands/city-view.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import {Sheet} from '#menu/sheet.ts'
import type {Engine} from '#render/engine.ts'
import {City} from '#rules/city.ts'
import {Game} from '#rules/game.ts'

export function locate(options: {readonly bytes: ArrayBuffer}) {
	return {another: () => new City(options.bytes), bytes: options.bytes, city: new City(options.bytes)}
}

export const running = Effect.fn('Stage.running')(function* (options: {
	readonly another: () => City
	readonly canvas: HTMLCanvasElement
	readonly city: City
	readonly develop: () => void
	readonly engine: Engine
	readonly run: (effect: Effect.Effect<void>) => void
	readonly screen: HTMLElement
	readonly sight: ArrayBuffer
}) {
	const localGame = new Game(options.city)
	localGame.start(0)
	localGame.join(0)
	const streets = new CityView(options.city, options.sight)
	const hands = new Hands({
		canvas: options.canvas,
		land: options.city,
		run: options.run,
		screen: options.screen,
		signal: yield* Effect.abortSignal
	})
	const edges = yield* Effect.forkScoped(hands.prepare(playerOf(localGame, 0)))
	const brushes = yield* makeBrushes(options.engine.device, options.engine.glass)
	yield* Fiber.join(edges)
	return {
		actors: new Actors(options.engine.cast),
		another: options.another,
		brushes,
		camera: new Camera(streets),
		city: options.city,
		hands,
		localGame,
		sheet: new Sheet(options.canvas, yield* Effect.abortSignal, {
			develop: options.develop,
			release: () => {
				hands.release()
			}
		}),
		streets
	}
})
