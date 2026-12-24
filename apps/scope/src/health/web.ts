import {Array, Option, Struct} from 'effect'

import {Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import type {WebHost} from '@deslop/components/web/page'
import {WallView} from '@deslop/components/web/wall'

// The check_apps card: the screen's own wall, one app alone already opened.
export function appsView(h: WebHost, tiles: readonly Tile[]) {
	const wall = Wall.make({tiles})
	const only = Option.filter(Array.head(wall.tiles), () => wall.tiles.length === 1)
	return WallView(h, {app: 'scope', opened: Option.map(only, Struct.get('id')), wall})
}
