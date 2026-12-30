import {Array, Effect} from 'effect'

import {Held} from './meter.ts'
import type {Levels} from './nib-worker.ts'

export const synthesize = Effect.fn('Brushwork.synthesize')(function* (plate: ArrayBuffer = new ArrayBuffer(0)) {
	return yield* Effect.callback<Levels>(resume => {
		const worker = new Worker(new URL('nib-worker.ts', import.meta.url), {type: 'module'})
		worker.addEventListener('message', (event: MessageEvent<Levels>) => {
			worker.terminate()
			resume(Effect.succeed(event.data))
		})
		worker.addEventListener('error', event => {
			worker.terminate()
			resume(Effect.die(event.message))
		})
		worker.addEventListener('messageerror', () => {
			worker.terminate()
			resume(Effect.die('Invalid brush data'))
		})
		worker.postMessage(plate, {transfer: [plate]})
		return Effect.sync(() => worker.terminate())
	})
})

export function brushwork(device: GPUDevice, levels: Levels) {
	const texture = device.createTexture({
		format: 'rgba8unorm',
		label: Held.Atlas,
		mipLevelCount: levels.length,
		size: [1024, 1024],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	Array.forEach(levels, (pixels, mipLevel) => {
		const width = 1024 / 2 ** mipLevel
		device.queue.writeTexture({mipLevel, texture}, pixels, {bytesPerRow: width * 4}, [width, width])
	})
	return {texture}
}
