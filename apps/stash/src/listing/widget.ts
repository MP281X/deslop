import {Array, Function, Option} from 'effect'

import {countFormat, countOf, noneOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {PicturesScene} from '@deslop/components/widget'

import {wallPicture} from '#home/screen.ts'
import type {NoteItem} from '#notes/contract.ts'
import {titleOf} from '#tiles/shared.ts'

// The newest saves with a picture. A tap leads to the wall they all stand on from a small widget, which opens one address, and to the save from a larger one.
export function stashWidget(read: {
	readonly fresh: number
	readonly items: readonly NoteItem[]
	readonly stuck: number
	readonly total: number
}) {
	return {
		link: '/',
		scene: PicturesScene.make({
			// Never what a save is called, as anyone sees the Lock Screen.
			glance: {
				brief: read.stuck > 0 ? `${read.stuck} stuck` : countFormat.format(read.total),
				detail: Option.liftPredicate(
					read.stuck > 0 ? `${read.stuck} stuck` : `${read.fresh} today`,
					() => read.total > 0
				),
				title: read.total > 0 ? countOf(read.total, 'save', 'saves') : noneOf('saves')
			},
			pictures: Array.map(read.items, note => ({
				link: Tile.address(note.id),
				name: titleOf(note),
				path: Option.map(note.picture, wallPicture)
			}))
		}),
		spoken: Option.match(Array.head(read.items), {
			onNone: Function.constant(noneOf(read.total > 0 ? 'pictures' : 'saves')),
			onSome: titleOf
		})
	}
}
