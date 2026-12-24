import type {Tile} from '@deslop/components/wall'
import type {WebHost} from '@deslop/components/web/page'
import {WallCard} from '@deslop/components/web/wall'

// The check_apps card: the page's own rows, or one app alone opened.
export function appsView(h: WebHost, tiles: readonly Tile[]) {
	return WallCard(h, {app: 'scope', count: tiles.length, noun: 'apps', span: 'today', tiles})
}
