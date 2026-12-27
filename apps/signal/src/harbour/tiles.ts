// The first picture's sheets, small, cut from one file of tiles in rows of four.
import {Array, Effect} from 'effect'

import {MirroredRepeatWrapping, Texture} from 'three'

import tilesUrl from './tiles.webp?url'

import {fetchPicture} from '#worlds/files.ts'

const EDGE = 256
const ROW = 4

// Shows the first `count` tiles, each by its number, and hands them back to be thrown away.
export const showTiles = Effect.fn('Tiles.showTiles')(function* (
	count: number,
	show: (tile: number, texture: Texture) => void
) {
	const page = yield* fetchPicture(tilesUrl)
	const tiles = yield* Effect.all(
		Array.makeBy(count, tile =>
			Effect.promise(() => createImageBitmap(page, (tile % ROW) * EDGE, Math.floor(tile / ROW) * EDGE, EDGE, EDGE))
		),
		{concurrency: 'unbounded'}
	)
	page.close()
	return Array.map(tiles, (picture, tile) => {
		const texture = new Texture(picture)
		texture.flipY = false
		texture.wrapS = MirroredRepeatWrapping
		texture.wrapT = MirroredRepeatWrapping
		texture.needsUpdate = true
		show(tile, texture)
		return texture
	})
})
