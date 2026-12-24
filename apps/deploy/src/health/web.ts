import {Array, Option, Record, Struct, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {Tile} from '@deslop/components/wall'
import type {WebHost} from '@deslop/components/web/page'
import {WallCard} from '@deslop/components/web/wall'

// The list_apps card: the page's own rows of what was found, or the one thing asked for opened.
export function appsView(h: WebHost, tiles: readonly Tile[], options: {readonly alone: boolean}) {
	return WallCard(h, {
		app: 'deploy',
		count: Array.countBy(tiles, tile => Record.has<string, string>(APP_TITLES, tile.id)),
		noun: 'apps',
		tiles: options.alone ? Array.takeRight(tiles, 1) : tiles
	})
}

// Every tile on a row of its own, in place of the one that holds it.
export function apart(tiles: readonly Tile[]) {
	return pipe(
		tiles,
		Array.filter(tile => !Array.some(tiles, held => Option.contains(held.within, tile.id))),
		Array.map(tile => Tile.make(Struct.assign(tile, {within: Option.none()})))
	)
}
