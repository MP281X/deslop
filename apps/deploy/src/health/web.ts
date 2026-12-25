import {Array} from 'effect'

import {Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import type {WebHost} from '@deslop/components/web/page'
import {WallCard} from '@deslop/components/web/wall'

// The list_apps card: the page's own tiles of what was found, or of the one thing asked for.
export function appsView(h: WebHost, tiles: readonly Tile[], options: {readonly alone: boolean}) {
	return WallCard(h, {
		app: 'deploy',
		noun: 'apps',
		wall: Wall.make({tiles: options.alone ? Array.takeRight(tiles, 1) : tiles})
	})
}
