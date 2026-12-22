import {Option, Predicate} from 'effect'

import type {ListColumnOptions} from '@deslop/components/web/list'
import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture} from '@deslop/components/web/status'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {noteRow} from '#home/screen.ts'
import {withTag} from '#home/screen.ts'
import type {TagName} from '#notes/contract.ts'

// A row's picture is one square, so every row keeps one height and the figure one edge however its picture loads.
const THUMBNAIL = {height: 36, width: 36}

// A note's columns: its picture, or its source's logo where it has none, its title over where it is from, and when it was saved, as `2 h` or `13 Dec`.
export const COLUMNS = {
	figure: {end: true, label: 'Saved', width: '48px'},
	name: {label: 'Note', width: 'minmax(0, 1fr)'},
	picture: {label: 'Picture', width: '36px'}
} satisfies Record<string, ListColumnOptions>

// A note's row: its title over its line.
export const ROW_HEIGHT = 53

export const TRACKS = [COLUMNS.picture, COLUMNS.name, COLUMNS.figure]

// Where a note is from, leading its row: the platform's or site's logo, or its kind's symbol where it has none.
export function sourceLogo(h: WebHost, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	return Mark(h, {
		large: true,
		...(Predicate.hasProperty(note.mark, 'source') && {source: note.mark.source}),
		pale: Predicate.hasProperty(note.mark, 'pale') && note.mark.pale,
		symbol: Predicate.hasProperty(note.mark, 'symbol') ? note.mark.symbol : 'link'
	})
}

// A note's picture in its row at one square size, its fill standing in while it loads.
export function thumbnail(h: WebHost, src: string) {
	return Picture(h, src, {size: THUMBNAIL})
}

// The home's address once the rail narrows its notes to one tag, or with none to all of them, as choosing it in place gives.
export function filterHref(tag: Option.Option<TagName>) {
	return StashRoute.Home.href({search: {q: Option.none(), tag}})
}

// The home's address once a tag filters its notes, as applying the tag in place gives.
export function tagHref(screen: StashScreen, tag: TagName) {
	return StashRoute.Home.href({search: {q: Option.some(withTag(screen.searchText, tag)), tag: Option.none()}})
}
