// Everything the moving player needs after the first view of the street.
import {Effect, Option} from 'effect'

import {Actors} from './actors.ts'

import {Camera} from '#hands/camera.ts'
import {CityView} from '#hands/city-view.ts'
import type {Scenery} from '#hands/city-view.ts'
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
	readonly engine: Engine
	readonly rename: (name: string) => void
	readonly run: (effect: Effect.Effect<void>) => void
	readonly screen: HTMLElement
	readonly sight: ArrayBuffer
}) {
	const localGame = new Game(options.city)
	localGame.start(0)
	localGame.join(0)
	const streets = new CityView(options.city, options.sight)
	const activeScenery: {current: Scenery} = {current: streets}
	const scenery: Scenery = {
		ground: (x, z) => activeScenery.current.ground(x, z),
		near: (x, z, r) => activeScenery.current.near(x, z, r),
		get start() {
			return activeScenery.current.start
		}
	}
	const hands = new Hands({
		canvas: options.canvas,
		run: options.run,
		screen: options.screen,
		signal: yield* Effect.abortSignal
	})
	const camera = new Camera(scenery)
	const brushes = yield* makeBrushes(options.engine.device, options.engine.glass)
	return {
		actors: new Actors(options.engine.cast),
		another: options.another,
		brushes,
		camera,
		city: options.city,
		hands,
		localGame,
		setScenery: (override: Option.Option<Scenery>, framing: {readonly shoulder: boolean}) => {
			activeScenery.current = Option.getOrElse(override, () => streets)
			camera.reset(activeScenery.current.start.hero, framing)
		},
		sheet: new Sheet(options.canvas, yield* Effect.abortSignal, {
			release: () => {
				hands.release()
			},
			rename: options.rename
		}),
		streets
	}
})
