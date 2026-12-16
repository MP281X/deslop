import {it, assert} from '@effect/vitest'

import {Array, Option} from 'effect'

import {scanBounds, scanAddress} from './shared.ts'

it('stops at a single mark before a rule and leaves a spread intact', () => {
	const pixels = new Uint8ClampedArray(
		Array.makeBy(100 * 200 * 4, i => {
			if (i % 4 === 3) return 255
			if (i >= 20 && i < 23) return 175
			return Math.floor(i / 4) % 100 === 6 || Math.floor(i / 4) % 100 === 91 ? 0 : 255
		})
	)
	assert.deepStrictEqual(scanBounds(100, 200, pixels), {height: 200, left: 5, top: 0, width: 86})
	assert.deepStrictEqual(scanBounds(200, 100, pixels), {height: 100, left: 0, top: 0, width: 200})
})

it('only reads known page paths', () => {
	assert.deepStrictEqual(scanAddress('manga', '42'), Option.some('https://mangaberri.com/media/source/page/42'))
	assert.deepStrictEqual(scanAddress('manga', '../42'), Option.none())
	assert.deepStrictEqual(scanAddress('file', 'x.svg'), Option.none())
})
