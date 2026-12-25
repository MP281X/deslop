import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {imageSize} from './pictures.ts'

function png(width: number, height: number) {
	const bytes = new Uint8Array(24)
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
	const view = new DataView(bytes.buffer)
	view.setUint32(16, width, false)
	view.setUint32(20, height, false)
	return bytes
}

function gif(width: number, height: number) {
	const bytes = new Uint8Array(10)
	bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
	const view = new DataView(bytes.buffer)
	view.setUint16(6, width, true)
	view.setUint16(8, height, true)
	return bytes
}

function webpVp8(width: number, height: number) {
	const bytes = new Uint8Array(30)
	bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20])
	const view = new DataView(bytes.buffer)
	view.setUint16(26, width, true)
	view.setUint16(28, height, true)
	return bytes
}

function webpVp8l(width: number, height: number) {
	const bytes = new Uint8Array(30)
	bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c])
	const w = width - 1
	const h = height - 1
	bytes[21] = w & 0xff
	bytes[22] = ((w >> 8) & 0x3f) | ((h & 0x03) << 6)
	bytes[23] = (h >> 2) & 0xff
	bytes[24] = (h >> 10) & 0x0f
	return bytes
}

function webpVp8x(width: number, height: number) {
	const bytes = new Uint8Array(30)
	bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58])
	const w = width - 1
	const h = height - 1
	bytes[24] = w & 0xff
	bytes[25] = (w >> 8) & 0xff
	bytes[26] = (w >> 16) & 0xff
	bytes[27] = h & 0xff
	bytes[28] = (h >> 8) & 0xff
	bytes[29] = (h >> 16) & 0xff
	return bytes
}

function jpeg(width: number, height: number, options?: {readonly little?: boolean; readonly orientation?: number}) {
	const exif =
		options?.orientation === undefined
			? new Uint8Array(0)
			: (() => {
					const little = options.little ?? true
					const seg = new Uint8Array(34)
					const view = new DataView(seg.buffer)
					seg.set([0xff, 0xe1])
					view.setUint16(2, 32, false)
					seg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4)
					seg.set(little ? [0x49, 0x49] : [0x4d, 0x4d], 10)
					view.setUint16(12, 42, little)
					view.setUint32(14, 8, little)
					view.setUint16(18, 1, little)
					view.setUint16(20, 0x0112, little)
					view.setUint16(22, 3, little)
					view.setUint32(24, 1, little)
					view.setUint16(28, options.orientation, little)
					return seg
				})()
	const sof = new Uint8Array(11)
	const view = new DataView(sof.buffer)
	sof.set([0xff, 0xc0])
	view.setUint16(2, 9, false)
	sof[4] = 8
	view.setUint16(5, height, false)
	view.setUint16(7, width, false)
	const out = new Uint8Array(2 + exif.length + sof.length)
	out.set([0xff, 0xd8], 0)
	out.set(exif, 2)
	out.set(sof, 2 + exif.length)
	return out
}

it('reads upright dimensions from PNG, GIF, WebP and JPEG headers including EXIF rotation', () => {
	assert.deepStrictEqual(imageSize(png(1200, 800)), Option.some({height: 800, width: 1200}))
	assert.deepStrictEqual(imageSize(gif(640, 480)), Option.some({height: 480, width: 640}))
	assert.deepStrictEqual(imageSize(webpVp8(1080, 1920)), Option.some({height: 1920, width: 1080}))
	assert.deepStrictEqual(imageSize(webpVp8l(720, 900)), Option.some({height: 900, width: 720}))
	assert.deepStrictEqual(imageSize(webpVp8x(2560, 1440)), Option.some({height: 1440, width: 2560}))
	assert.deepStrictEqual(imageSize(jpeg(1600, 900)), Option.some({height: 900, width: 1600}))
	assert.deepStrictEqual(
		imageSize(jpeg(1600, 900, {little: true, orientation: 6})),
		Option.some({height: 1600, width: 900})
	)
	assert.deepStrictEqual(
		imageSize(jpeg(1600, 900, {little: false, orientation: 8})),
		Option.some({height: 1600, width: 900})
	)
	assert.deepStrictEqual(
		imageSize(jpeg(1600, 900, {little: true, orientation: 3})),
		Option.some({height: 900, width: 1600})
	)
})

it('returns none for truncated or invalid image bytes', () => {
	assert.deepStrictEqual(imageSize(new Uint8Array(0)), Option.none())
	assert.deepStrictEqual(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xc0])), Option.none())
	assert.deepStrictEqual(imageSize(png(0, 100)), Option.none())
})
