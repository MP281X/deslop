// Three helpers beside the page that turn picture files into pixels. Each is lent to one picture until that has reached
// the graphics chip, so no more than three lie in memory.
import {Effect, Pool, Schema} from 'effect'

export const LANES = 3

// How a picture is kept: smoke and masks, the knight's sheet, the brush's three strokes, a painted surface, the sky.
export type Kind = typeof Kind.Type
export const Kind = Schema.Literals(['air', 'book', 'brush', 'colour', 'sky'])

export type Decoding = {
	readonly blob: Blob
	readonly height: number
	readonly isPressed: boolean
	readonly kind: Kind
	readonly width: number
}

// For each layer the picture itself, then its smaller sizes.
export type Decoded = readonly (readonly Uint8Array<ArrayBuffer>[])[]

export const openLanes = Pool.make({
	acquire: Effect.acquireRelease(
		// oxlint-disable-next-line unicorn/relative-url-style -- The search for unused files knows a worker only by its './'.
		Effect.sync(() => new Worker(new URL('./decoder.ts', import.meta.url), {type: 'module'})),
		worker =>
			Effect.sync(() => {
				worker.terminate()
			})
	),
	size: LANES
})

export const decodeIn = Effect.fn('Lanes.decodeIn')((worker: Worker, asked: Decoding) =>
	Effect.callback<Decoded>(resume => {
		worker.addEventListener(
			'message',
			(event: MessageEvent<Decoded>) => {
				resume(Effect.succeed(event.data))
			},
			{once: true}
		)
		worker.addEventListener(
			'error',
			event => {
				resume(Effect.die(event))
			},
			{once: true}
		)
		// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker is one receiver: it takes no origin.
		worker.postMessage(asked)
	})
)
