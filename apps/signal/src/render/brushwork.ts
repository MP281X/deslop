import {Array, Effect} from 'effect'

import {Held} from './meter.ts'
import type {Levels, NibWork} from './nib-worker.ts'

import {hire} from '#stretch/workers.ts'

export const synthesize = Effect.fn('Brushwork.synthesize')((plate: ArrayBuffer = new ArrayBuffer(0)) =>
	Effect.callback<Levels>(resume => {
		const worker = hire<NibWork>(new Worker(new URL('nib-worker.ts', import.meta.url), {type: 'module'}), {
			answers: levels => {
				worker.terminate()
				resume(Effect.succeed(levels))
			},
			fails: reason => {
				resume(Effect.die(`Brush worker failed: ${reason}`))
			}
		})
		worker.send(plate, [plate])
		return Effect.sync(worker.terminate)
	})
)

export function brushwork(device: GPUDevice, levels: Levels) {
	const texture = device.createTexture({
		format: 'rg8unorm',
		label: Held.Atlas,
		mipLevelCount: levels.length,
		size: [1024, 1024],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	Array.forEach(levels, (pixels, mipLevel) => {
		const width = 1024 / 2 ** mipLevel
		device.queue.writeTexture({mipLevel, texture}, pixels, {bytesPerRow: width * 2}, [width, width])
	})
	return {texture}
}
