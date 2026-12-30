import {makeNoiseTextureData} from './palette.ts'

import {forRange} from '#rules/math.ts'

// The first MiB is the seamless 1024² nib plate: 460 groups of bowed,
// interrupted strokes. Keep pressure in R, separate from the paper teeth.
// Averaging the four raw channels avoids premultiplying by random alpha.
export function brushwork(device: GPUDevice, parcel: ArrayBuffer) {
	const side = 1024
	const cells = side * side
	const plate = new Uint8Array(parcel, 0, cells)
	const pixels = makeNoiseTextureData(side)
	forRange(0, cells, i => {
		pixels[i * 4] = plate[i] ?? 0
	})
	const texture = device.createTexture({
		format: 'rgba8unorm',
		mipLevelCount: 11,
		size: [side, side],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	const memory = {bytes: 0}
	forRange(0, texture.mipLevelCount, mipLevel => {
		const width = side / 2 ** mipLevel
		if (mipLevel > 0) {
			const stride = width * 8
			forRange(0, width * width * 4, i => {
				const at = Math.floor(i / (width * 4)) * stride + Math.floor(i / 4) * 8 + (i % 4)
				pixels[i] = Math.floor(
					0.5 +
						((pixels[at] ?? 0) + (pixels[at + 4] ?? 0) + (pixels[at + stride] ?? 0) + (pixels[at + stride + 4] ?? 0)) *
							0.25
				)
			})
		}
		device.queue.writeTexture({mipLevel, texture}, pixels, {bytesPerRow: width * 4}, [width, width])
		memory.bytes += width * width * 4
	})
	// The remaining WebP holds sixteen cutouts: shade, pen, petals, coverage.
	return {atlas: new Blob([new Uint8Array(parcel, cells)]), bytes: memory.bytes, texture}
}
