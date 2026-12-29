// Everything the moving player needs after the first view of Sanctuary Hub.
import {Effect, Option} from 'effect'

import {Actors} from './actors.ts'

import {Camera} from '#hands/camera.ts'
import {WorldView} from '#hands/city-view.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import {Sheet} from '#menu/sheet.ts'
import type {Engine} from '#render/engine.ts'
import {Game} from '#rules/game.ts'
import {World} from '#rules/world.ts'

export function locate() {
	return {another: () => new World(), world: new World()}
}

export const running = Effect.fn('Stage.running')(function* (options: {
	readonly another: () => World
	readonly canvas: HTMLCanvasElement
	readonly develop: () => void
	readonly engine: Engine
	readonly reached: () => Option.Option<number>
	readonly rename: (name: string) => void
	readonly run: (effect: Effect.Effect<void>) => void
	readonly screen: HTMLElement
	readonly world: World
}) {
	const localGame = new Game(options.world)
	localGame.start(0)
	localGame.join(0)
	const streets = new WorldView(options.world)
	const hands = new Hands({
		canvas: options.canvas,
		run: options.run,
		screen: options.screen,
		signal: yield* Effect.abortSignal
	})
	const brushes = yield* makeBrushes(options.engine.device, options.engine.glass)
	return {
		actors: new Actors(options.engine.cast),
		another: options.another,
		brushes,
		camera: new Camera(streets),
		hands,
		localGame,
		sheet: new Sheet(options.canvas, yield* Effect.abortSignal, {
			develop: options.develop,
			reached: () => Option.getOrElse(options.reached(), () => localGame.reachedOf(0)),
			release: () => {
				hands.release()
			},
			rename: options.rename,
			warp: index => {
				hands.warp(index)
			}
		}),
		streets,
		world: options.world
	}
})
