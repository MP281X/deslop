// The painter's own tools, made or decoded once: the grain of paper and brush, the plates of strokes and the sky.
import {Array, Effect} from 'effect'

import {Held} from './meter.ts'
import {withMips} from './mips.ts'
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

export function uploadGrain(device: GPUDevice, noise: Levels[number]) {
	const texture = device.createTexture({
		format: 'rgba8unorm',
		label: Held.Atlas,
		size: [512, 512],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	device.queue.writeTexture({texture}, noise, {bytesPerRow: 2048}, [512, 512])
	return texture
}

export function uploadClouds(device: GPUDevice, plate: ArrayBuffer) {
	const texture = device.createTexture({
		format: 'r8unorm',
		label: Held.Atlas,
		size: [4096, 652],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	device.queue.writeTexture({texture}, plate, {bytesPerRow: 4096}, [4096, 652])
	return texture
}

export function uploadPlate(device: GPUDevice, image: Blob) {
	return withMips(image, chain => {
		const [first] = chain
		const texture = device.createTexture({
			format: 'rgba8unorm',
			label: Held.Atlas,
			mipLevelCount: chain.length,
			size: [first.width, first.height],
			usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.RENDER_ATTACHMENT
		})
		Array.forEach(chain, (source, mipLevel) => {
			device.queue.copyExternalImageToTexture({source}, {mipLevel, texture}, [source.width, source.height])
		})
		return texture
	})
}

// One parcel holds the seed of the nib and, behind it, the plate of strokes.
export const uploadBook = Effect.fn('Brushwork.uploadBook')(function* (device: GPUDevice, bytes: ArrayBuffer) {
	const plate = new Blob([new Uint8Array(bytes, 1024 * 1024)])
	const [levels, strokes] = yield* Effect.all([synthesize(bytes), uploadPlate(device, plate)], {
		concurrency: 'unbounded'
	})
	const nib = device.createTexture({
		format: 'rg8unorm',
		label: Held.Atlas,
		mipLevelCount: levels.length,
		size: [1024, 1024],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	Array.forEach(levels, (pixels, mipLevel) => {
		const width = 1024 / 2 ** mipLevel
		device.queue.writeTexture({mipLevel, texture: nib}, pixels, {bytesPerRow: width * 2}, [width, width])
	})
	return {nib, strokes}
})
