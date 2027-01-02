// Everything the moving player needs after the first view of the lagoon.
import type {Option} from 'effect'
import {Effect} from 'effect'

import {Actors} from './actors.ts'

import {Atlas} from '#atlas/atlas.ts'
import {Camera} from '#hands/camera.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import type {Roster} from '#lobby/client.ts'
import {Sheet} from '#menu/sheet.ts'
import type {Engine} from '#render/engine.ts'
import type {Land} from '#rules/land.ts'

export type World = {
	readonly actors: Actors
	readonly atlas: Atlas
	readonly brushes: Effect.Success<ReturnType<typeof makeBrushes>>
	readonly camera: Camera
	readonly hands: Hands
	readonly sheet: Sheet
}

export const running = Effect.fn('Stage.running')(function* (options: {
	readonly approach: (at: {readonly x: number; readonly yaw?: number; readonly z: number}) => void
	readonly canvas: HTMLCanvasElement
	readonly engine: Engine
	readonly land: Land
	readonly parcel: ArrayBuffer
	readonly rename: (name: string) => void
	readonly roster: () => Option.Option<Roster>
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
	const brushes = yield* makeBrushes(options.engine.device, options.engine.glass)
	const signal = yield* Effect.abortSignal
	return {
		actors: new Actors(options.engine.cast),
		atlas: new Atlas({
			approach: options.approach,
			land: options.land,
			parcel: options.parcel,
			resume: () => hands.lockMouse(),
			roster: options.roster,
			run: options.run,
			signal
		}),
		brushes,
		camera,
		hands,
		sheet: new Sheet(options.canvas, signal, {
			release: () => {
				hands.release()
			},
			rename: options.rename,
			roster: options.roster,
			run: options.run
		})
	} satisfies World
})
