// Everything the moving player needs after the first view of the street.
import {Effect, Fiber} from 'effect'

import {Actors} from './actors.ts'
import {playerOf} from './player.ts'

import {Camera} from '#hands/camera.ts'
import {CityView} from '#hands/city-view.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import type {Engine} from '#render/engine.ts'
import {City} from '#rules/city.ts'
import {Game} from '#rules/game.ts'

export const running = Effect.fn('Stage.running')(function* (options: {
	readonly bytes: ArrayBuffer
	readonly canvas: HTMLCanvasElement
	readonly engine: Engine
	readonly run: (effect: Effect.Effect<void>) => void
	readonly screen: HTMLElement
	readonly sight: ArrayBuffer
}) {
	const city = new City(options.bytes)
	const localGame = new Game(city)
	localGame.start(0)
	localGame.join(0)
	const streets = new CityView(city, options.sight)
	const hands = new Hands({
		canvas: options.canvas,
		land: city,
		run: options.run,
		screen: options.screen,
		signal: yield* Effect.abortSignal
	})
	const edges = yield* Effect.forkScoped(hands.prepare(playerOf(localGame, 0)))
	const brushes = yield* makeBrushes(options.engine.device, options.engine.glass)
	yield* Fiber.join(edges)
	return {
		actors: new Actors(options.engine.cast),
		another: () => new City(options.bytes),
		brushes,
		camera: new Camera(streets),
		city,
		hands,
		localGame,
		streets
	}
})
