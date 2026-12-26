import type {DateTime} from 'effect'
import {Array, Function, HashMap, HashSet, Option, String, Tuple, pipe} from 'effect'

import {noneOf} from '@deslop/components/format'
import {PICTURES} from '@deslop/runtime/server/widget'
import type {PicturesWidget} from '@deslop/runtime/server/widget'

import type {ChapterEntry, ProgressPoint} from './contract.ts'

import {chapterPath, indexLibrary, libraryRows, shelfOf} from '#library/screen.ts'
import {scanPath} from '#reader/shared.ts'

// The first covers of the shelf the app opens on. A tap leads there from a small widget, which opens one address, and to the chapter from a larger one.
export function opmWidget(
	entries: readonly ChapterEntry[],
	progress: readonly ProgressPoint[],
	now: DateTime.Utc
): typeof PicturesWidget.Type {
	const places = HashMap.fromIterable(Array.map(progress, point => Tuple.make(point.key, point)))
	const library = indexLibrary(entries)
	const shelves = {manga: libraryRows(library.manga, now, places), webcomic: libraryRows(library.webcomic, now, places)}
	const rows = shelfOf(shelves, 'chapters', '', {failed: HashSet.empty(), gone: HashSet.empty()}).rows
	const none = noneOf('chapters')
	return {
		link: '/',
		scene: {
			glance: Option.match(Array.head(rows), {
				onNone: () => ({brief: '0', detail: Option.none(), title: none}),
				onSome: row => ({brief: row.badge.label, detail: Option.some(row.word), title: row.title})
			}),
			pictures: pipe(
				rows,
				Array.take(PICTURES),
				Array.map(row => ({
					link: chapterPath(row.identity, 'chapters'),
					name: row.badge.label,
					// Only a scan this server hands out.
					path: pipe(Option.fromUndefinedOr(row.cover), Option.map(scanPath), Option.filter(String.startsWith('/')))
				}))
			)
		},
		spoken: Option.match(Array.head(rows), {onNone: Function.constant(none), onSome: row => row.title})
	}
}
