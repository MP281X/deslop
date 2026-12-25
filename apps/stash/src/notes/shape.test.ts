import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {shapeOf} from './shape.ts'

it.each([
	['GIF', '4749463839618002e001', 1.333],
	['JPEG', 'ffd8ffe000040000ffc400040000ffc200110802580320', 1.333],
	// Its Exif part says the camera was held on its side.
	[
		'turned JPEG',
		'ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000ffc000110802580320',
		0.75
	],
	['PNG', '89504e470d0a1a0a0000000d494844520000032000000258', 1.333],
	['lossless WebP', '5249464600000000574542505650384c000000002f1fc39500', 1.333],
	['lossy WebP', '52494646000000005745425056503820000000000000009d012a20035802', 1.333],
	['transparent WebP', '5249464600000000574542505650385800000000000000001f0300570200', 1.333]
])('reads the shape of a %s', (_, header, shape) => {
	assert.deepStrictEqual(shapeOf(Buffer.from(header, 'hex')), Option.some(shape))
})

it('says none for what is cut short or no picture', () => {
	assert.deepStrictEqual(shapeOf(new Uint8Array(0)), Option.none())
	assert.deepStrictEqual(shapeOf(Buffer.from('ffd8ffc0', 'hex')), Option.none())
	assert.deepStrictEqual(shapeOf(Buffer.from('<!doctype html><title>Sign in</title>')), Option.none())
})
