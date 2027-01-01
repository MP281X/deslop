// The painter's own tools, made or decoded once: the grain of paper and brush, the plates of strokes and the sky.
import {Array, Effect} from 'effect'

import type {GrainWork} from './grain-worker.ts'
import {Held, blockOf, levelOf} from './meter.ts'
import {withMips} from './mips.ts'

import {hire} from '#stretch/workers.ts'

export const synthesize = Effect.fn('Brushwork.synthesize')((side: number) =>
	Effect.callback<Uint8Array<ArrayBuffer>>(resume => {
		const worker = hire<GrainWork>(new Worker(new URL('grain-worker.ts', import.meta.url), {type: 'module'}), {
			answers: bytes => {
				worker.terminate()
				resume(Effect.succeed(bytes))
			},
			fails: reason => {
				resume(Effect.die(`Brush worker failed: ${reason}`))
			}
		})
		worker.send(side, [])
		return Effect.sync(worker.terminate)
	})
)

export type Plate = {
	readonly format: GPUTextureFormat
	readonly height: number
	readonly held: string
	readonly width: number
}

// A plate of numbers and its smaller levels.
export function uploadLevels(
	device: GPUDevice,
	plate: Plate,
	levels: readonly (ArrayBuffer | Uint8Array<ArrayBuffer>)[]
) {
	const texture = device.createTexture({
		format: plate.format,
		label: plate.held,
		mipLevelCount: levels.length,
		size: [plate.width, plate.height],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	Array.forEach(levels, (pixels, mipLevel) => {
		const [width, height] = levelOf(plate, mipLevel)
		const rows = height / blockOf(plate.format)
		device.queue.writeTexture({mipLevel, texture}, pixels, {bytesPerRow: pixels.byteLength / rows}, [width, height])
	})
	return texture
}

// A drawing and its smaller levels.
export function uploadImages(
	device: GPUDevice,
	chain: Array.NonEmptyReadonlyArray<ImageBitmap | OffscreenCanvas>,
	options: {readonly held: string; readonly premultipliedAlpha: boolean}
) {
	const [first] = chain
	const texture = device.createTexture({
		format: 'rgba8unorm',
		label: options.held,
		mipLevelCount: chain.length,
		size: [first.width, first.height],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.RENDER_ATTACHMENT
	})
	Array.forEach(chain, (source, mipLevel) => {
		device.queue.copyExternalImageToTexture(
			{source},
			{mipLevel, premultipliedAlpha: options.premultipliedAlpha, texture},
			[source.width, source.height]
		)
	})
	return texture
}

export function uploadPlate(device: GPUDevice, image: Blob) {
	return withMips(image, chain => uploadImages(device, chain, {held: Held.Atlas, premultipliedAlpha: false}))
}
