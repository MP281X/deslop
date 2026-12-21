import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {namedSize, sizeOfTitle, sizeTitle} from './shared.ts'
import {pictureSize} from './sizes.ts'

const PNG = Uint8Array.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0xb0, 0, 0, 2, 0x76
])
// A JPEG whose EXIF orientation 6 turns its stored 400×300 frame upright, so it is drawn 300 wide.
const TURNED_JPEG = Uint8Array.from([
	0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3,
	0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 0x2c, 1, 0x90, 3, 1, 0x22, 0
])

it('reads a picture’s drawn shape from its header, turned as its EXIF orientation says', () => {
	assert.deepStrictEqual(pictureSize(PNG), Option.some({height: 630, width: 1200}))
	assert.deepStrictEqual(pictureSize(TURNED_JPEG), Option.some({height: 400, width: 300}))
	assert.deepStrictEqual(
		pictureSize(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02])),
		Option.some({height: 600, width: 800})
	)
	assert.deepStrictEqual(pictureSize(new Uint8Array(16)), Option.none())
	assert.deepStrictEqual(pictureSize(Uint8Array.from([1, 2, 3])), Option.none())
})

it('carries a shape through a Markdown title and refuses any other title', () => {
	assert.deepStrictEqual(sizeOfTitle(sizeTitle({height: 630, width: 1200})), Option.some({height: 630, width: 1200}))
	assert.deepStrictEqual(sizeOfTitle('A map'), Option.none())
	assert.deepStrictEqual(sizeOfTitle('0x10'), Option.none())
})

it('answers none for a header packed with short segments instead of exhausting the stack', () => {
	const comments = Array.flatten(Array.makeBy(32_000, () => [0xff, 0xfe, 0x00, 0x02]))
	assert.isTrue(Option.isNone(pictureSize(Uint8Array.from([0xff, 0xd8, ...comments]))))
})

it('finds the shape an article names for the picture at an address, and none for one it does not name', () => {
	const markdown = '![A](picture:1 "300x400")\n\n![B](picture:12)'
	assert.deepStrictEqual(
		namedSize(markdown, '/api/notes/n/pictures/1?v=.read-ab'),
		Option.some({height: 400, width: 300})
	)
	assert.deepStrictEqual(namedSize(markdown, '/api/notes/n/pictures/12'), Option.none())
	assert.deepStrictEqual(namedSize(markdown, '/api/notes/n/cover'), Option.none())
	// An example in code names no picture.
	assert.deepStrictEqual(
		namedSize(`\`\`\`\n![A](picture:1 "600x200")\n\`\`\`\n\n${markdown}`, '/api/notes/n/pictures/1'),
		Option.some({height: 400, width: 300})
	)
})
