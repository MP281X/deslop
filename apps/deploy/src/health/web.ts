import {Array, Option, Struct, pipe} from 'effect'

import {noneOf} from '@deslop/components/format'
import {Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import {AnswerLead} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {WallView} from '@deslop/components/web/wall'

// The list_apps card: the screen's own wall with the tiles of what was found, and the one thing asked for already opened.
export function appsView(h: WebHost, tiles: readonly Tile[], options: {readonly alone: boolean}) {
	if (Array.isReadonlyArrayEmpty(tiles)) {
		return AnswerLead(h, {note: {text: '', tone: Option.none()}, value: {text: noneOf('apps'), tone: Option.none()}})
	}
	return WallView(h, {
		app: 'deploy',
		opened: pipe(
			Array.last(tiles),
			Option.filter(() => options.alone),
			Option.map(Struct.get('id'))
		),
		wall: Wall.make({tiles})
	})
}
