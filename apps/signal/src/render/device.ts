// The graphics chip goes with the scope that asked for it, whatever fails after it came.
import {Array, Effect, Fiber, MutableRef, Predicate} from 'effect'

import {standsStill} from '#stretch/signs.ts'

// Seconds the browser may take to hand over the graphics.
export const ANSWER = 5

export class RenderError {
	readonly _tag = 'RenderError'
	readonly cause: unknown
	readonly message: string
	constructor(options: {readonly cause?: unknown; readonly message: string}) {
		this.cause = options.cause
		this.message = options.message
	}
}

function answers<A, E, R>(request: Effect.Effect<A, E, R>) {
	return Effect.raceFirst(request, standsStill('The graphics', MutableRef.make(0), ANSWER))
}

// One that comes after the wait finds its scope closed and goes at once.
export const ownDevice = Effect.fn('Render.ownDevice')(function* <D extends {readonly destroy: () => void}, E, R>(
	request: Effect.Effect<D, E, R>
) {
	const requested = yield* Effect.forkDetach(
		Effect.acquireRelease(request, device =>
			Effect.sync(() => {
				device.destroy()
			})
		)
	)
	return yield* answers(Fiber.join(requested))
})

export const openDevice = Effect.fn('Render.openDevice')(function* (canvas: HTMLCanvasElement) {
	if (Predicate.isUndefined(navigator.gpu)) {
		return yield* Effect.fail(new RenderError({message: 'WebGPU is unavailable in this browser'}))
	}
	const gpu = navigator.gpu
	const adapter = yield* answers(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU adapter'}),
			try: () => gpu.requestAdapter({powerPreference: 'high-performance'})
		})
	)
	if (Predicate.isNull(adapter)) return yield* Effect.fail(new RenderError({message: 'WebGPU adapter unavailable'}))
	const requiredFeatures = Array.filter<GPUFeatureName>(['texture-compression-astc', 'timestamp-query'], feature =>
		adapter.features.has(feature)
	)
	const device = yield* ownDevice(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU device'}),
			try: () => adapter.requestDevice({requiredFeatures})
		})
	)
	const context = canvas.getContext('webgpu')
	if (Predicate.isNull(context)) {
		return yield* Effect.fail(new RenderError({message: 'Could not acquire WebGPU canvas context'}))
	}
	const format = gpu.getPreferredCanvasFormat()
	context.configure({alphaMode: 'opaque', device, format})
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			context.unconfigure()
		})
	)
	return {context, device, format}
})
