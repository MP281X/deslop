// A picture's smaller sizes, for the graphics chip to choose from by distance.
import {Array, Number, Option, Tuple} from 'effect'

import {forRange} from '#rules/math.ts'

export type Pixels = Uint8Array<ArrayBuffer>
export type Level = {readonly height: number; readonly pixels: Pixels; readonly width: number}
export type Size = {readonly height: number; readonly width: number}

export type Mean = (a: number, b: number, c: number, d: number) => number

export function halved(size: Size) {
	if (size.width === 1 && size.height === 1) return Option.none<Size>()
	return Option.some<Size>({
		height: Number.max(1, Math.floor(size.height / 2)),
		width: Number.max(1, Math.floor(size.width / 2))
	})
}

// Smoke, masks and strokes keep their bytes as they are.
export function plainMean(a: number, b: number, c: number, d: number) {
	return Math.floor((2 + a + b + c + d) / 4)
}

// For painted surfaces the average belongs in linear light.
export class Light {
	private readonly encode = Uint8Array.from({length: 65_536}, (_, index) => {
		const value = index / 65_532
		return Math.floor(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055) + 0.5)
	})
	private readonly linear = Uint16Array.from({length: 256}, (_, index) =>
		Math.floor(16_383 * (index <= 10 ? index / (255 * 12.92) : ((index / 255 + 0.055) / 1.055) ** 2.4) + 0.5)
	)

	readonly mean = (a: number, b: number, c: number, d: number) =>
		this.encode[(this.linear[a] ?? 0) + (this.linear[b] ?? 0) + (this.linear[c] ?? 0) + (this.linear[d] ?? 0)] ?? 0
}

function smaller(level: Level, size: Size, channels: number, mean: Mean) {
	const pixels = level.pixels
	const made = new Uint8Array(size.width * size.height * channels)
	const step = level.width > 1 ? channels : 0
	const row = level.height > 1 ? channels * level.width : 0
	forRange(0, size.height, y => {
		const from = y * 2 * level.width * channels
		const to = y * size.width * channels
		forRange(0, size.width * channels, x => {
			const a = from + x * 2 - (x % channels)
			made[to + x] = mean(pixels[a] ?? 0, pixels[a + step] ?? 0, pixels[a + row] ?? 0, pixels[a + step + row] ?? 0)
		})
	})
	return {height: size.height, pixels: made, width: size.width} satisfies Level
}

// The picture itself and every smaller size, down to one pixel.
export function sizesFrom(first: Level, channels: number, mean: Mean) {
	return Array.unfold(Option.some(first), level =>
		Option.map(level, one =>
			Tuple.make(
				one.pixels,
				Option.map(halved(one), size => smaller(one, size, channels, mean))
			)
		)
	)
}
