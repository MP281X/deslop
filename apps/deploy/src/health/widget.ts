import {Array, HashSet, Option} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {countFormat} from '@deslop/components/format'
import type {Tile} from '@deslop/components/wall'
import {figureWidget} from '@deslop/runtime/server/widget'

const APPS = HashSet.fromIterable<string>(APP_NAMES)

// How many apps are up, with one lamp each.
export function deployWidget(tiles: readonly Tile[]) {
	const apps = Array.filter(tiles, tile => HashSet.has(APPS, tile.id))
	return figureWidget(
		Array.filter(tiles, tile => Option.isNone(tile.within)),
		{figure: countFormat.format(Array.countBy(apps, tile => tile.health !== 'broken')), words: 'up'},
		Array.map(apps, tile => ({health: tile.health, much: 1}))
	)
}
