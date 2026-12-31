import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, Number, Struct} from 'effect'

import {Meter} from './meter.ts'
import type {Metered} from './meter.ts'
import {withMips} from './mips.ts'

import {forRange} from '#rules/math.ts'
import {Step} from '#stage/steps.ts'

class Bitmap implements ImageBitmap {
	open = true
	readonly height: number
	readonly width: number

	constructor(side: number) {
		this.height = side
		this.width = side
	}

	close() {
		this.open = false
	}
}

it.effect(
	'uploads all levels of a sheet while they are open, then closes every one',
	Effect.fnUntraced(function* () {
		const made = Array.empty<Bitmap>()
		const widths = yield* withMips(
			new Blob([]),
			chain => {
				assert.isTrue(Array.every(made, Struct.get('open')))
				return Array.map(chain, Struct.get('width'))
			},
			(_source, options) =>
				Effect.sync(() => {
					const level = new Bitmap(options.resizeWidth ?? 1536)
					made[made.length] = level
					return level
				})
		)
		assert.deepStrictEqual(widths, [1536, 768, 384, 192, 96, 48, 24])
		assert.strictEqual(made.length, 7)
		assert.isFalse(Array.some(made, Struct.get('open')))
	})
)

it('counts the bytes of pictures copied to the graphics chip, by their size and format', () => {
	const seen = {copies: 0, uploads: 0}
	const texture = {
		createView: Function.constant({label: ''}),
		depthOrArrayLayers: 1,
		destroy: Function.constVoid,
		dimension: '2d',
		format: 'rgba8unorm',
		height: 1536,
		label: '',
		mipLevelCount: 7,
		sampleCount: 1,
		usage: 0,
		width: 1536
	} as const
	const device: Metered = {
		createBuffer: () => assert.fail('No buffer is asked for'),
		createTexture: Function.constant(texture),
		queue: {
			copyExternalImageToTexture: () => {
				seen.copies += 1
			},
			writeBuffer: Function.constVoid,
			writeTexture: Function.constVoid
		}
	}
	const meter = new Meter(device, {
		mark: Function.constVoid,
		spent: step => {
			if (step === Step.Upload) seen.uploads += 1
		}
	})
	forRange(0, 7, mipLevel => {
		const side = 1536 / 2 ** mipLevel
		device.queue.copyExternalImageToTexture({source: new Bitmap(side)}, {mipLevel, texture}, [side, side])
	})
	device.queue.copyExternalImageToTexture(
		{source: new Bitmap(8)},
		{texture: {...texture, format: 'r8unorm'}},
		{height: 4, width: 8}
	)
	meter.picture()
	const sheet = Number.sumAll(Array.makeBy(7, mipLevel => (1536 / 2 ** mipLevel) ** 2 * 4))
	assert.strictEqual(meter.counts['upload.bytes'], sheet + 8 * 4)
	assert.deepStrictEqual(seen, {copies: 8, uploads: 8})
})
