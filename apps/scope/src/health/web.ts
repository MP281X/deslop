import type {Wall} from '@deslop/components/wall'
import type {WebHost} from '@deslop/components/web/page'
import {WallCard} from '@deslop/components/web/wall'

// The check_apps card: the page's own apps, with the squares of their last day.
export function appsView(h: WebHost, wall: Wall) {
	return WallCard(h, {app: 'scope', noun: 'apps', wall})
}
