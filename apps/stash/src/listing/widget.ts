import {Array, Function, Option, pipe} from 'effect'

import {noneOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import type {PicturesWidget} from '@deslop/runtime/server/widget'

import {wallPicture} from '#home/screen.ts'
import type {NoteItem} from '#notes/contract.ts'
import {titleOf} from '#tiles/shared.ts'

// The newest saves with a picture.
export function stashWidget(notes: readonly NoteItem[]): typeof PicturesWidget.Type {
	const shown = pipe(
		notes,
		Array.filter(note => Option.isSome(note.picture)),
		Array.take(4)
	)
	return {
		link: Option.match(Array.head(shown), {onNone: Function.constant('/'), onSome: note => Tile.address(note.id)}),
		scene: {
			pictures: Array.map(shown, note => ({
				marked: note.status === 'failed',
				name: titleOf(note),
				path: Option.map(note.picture, wallPicture)
			}))
		},
		spoken: Option.match(Array.head(shown), {onNone: Function.constant(noneOf('saves')), onSome: titleOf})
	}
}
