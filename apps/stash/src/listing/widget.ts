import {Array, DateTime, Function, Option, pipe} from 'effect'

import {countFormat, countOf, noneOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {PICTURES} from '@deslop/runtime/server/widget'
import type {PicturesWidget} from '@deslop/runtime/server/widget'

import {wallPicture} from '#home/screen.ts'
import {NoteTile} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'
import {tileOf, titleOf} from '#tiles/shared.ts'

// The newest saves with a picture. A tap leads to the wall they all stand on from a small widget, which opens one address, and to the save from a larger one.
export function stashWidget(
	read: {readonly failed: readonly NoteItem[]; readonly items: readonly NoteItem[]; readonly total: number},
	now: DateTime.Utc
): typeof PicturesWidget.Type {
	const shown = pipe(
		read.items,
		Array.filter(note => Option.isSome(note.picture)),
		Array.take(PICTURES)
	)
	const stuck = Array.countBy(read.failed, note => NoteTile.isStuck(tileOf(note)))
	const fresh = Array.countBy(read.items, note =>
		DateTime.isGreaterThan(note.createdAt, DateTime.subtract(now, {days: 1}))
	)
	return {
		link: '/',
		scene: {
			// Never what a save is called, as anyone sees the Lock Screen.
			glance: {
				brief: stuck > 0 ? `${stuck} stuck` : countFormat.format(read.total),
				detail: Option.liftPredicate(stuck > 0 ? `${stuck} stuck` : `${fresh} today`, () => read.total > 0),
				title: read.total > 0 ? countOf(read.total, 'save', 'saves') : noneOf('saves')
			},
			pictures: Array.map(shown, note => ({
				link: Tile.address(note.id),
				name: titleOf(note),
				path: Option.map(note.picture, wallPicture)
			}))
		},
		spoken: Option.match(Array.head(shown), {onNone: Function.constant(noneOf('saves')), onSome: titleOf})
	}
}
