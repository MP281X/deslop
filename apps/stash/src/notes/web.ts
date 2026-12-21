import {Option, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture} from '@deslop/components/web/status'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {noteRow} from '#home/screen.ts'
import {withTag} from '#home/screen.ts'
import type {TagName} from '#notes/contract.ts'

// A note's columns, on the web and in the notes view: its mark, title and line, the state word first while it has one; then when it was saved, as `2 h` or `13 Dec`. Nothing an answer needs is ever dropped: a narrow pane sets the figure under the name.
export const COLUMNS = {
	figure: {end: true, label: 'Saved', width: 'max-content'},
	name: {label: 'Note', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

export const TRACKS = [COLUMNS.name, COLUMNS.figure]

// A note's source: its logo, or its kind's symbol where the site has none.
export function sourceLogo(h: WebHost, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	return Mark(h, {
		...(Predicate.hasProperty(note.mark, 'source') && {source: note.mark.source}),
		pale: Predicate.hasProperty(note.mark, 'pale') && note.mark.pale,
		symbol: Predicate.hasProperty(note.mark, 'symbol') ? note.mark.symbol : 'link'
	})
}

// A note's mark: its picture cropped square, or its source's while it has none or the picture fails, so every row starts on one edge.
export function noteMark(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>) {
	return Option.match(screen.picture(note), {
		onNone: () => sourceLogo(h, note),
		onSome: src => Mark(h, {failed: (el, event) => screen.pictureFailed(el, event, src), picture: src})
	})
}

// A note's picture at its own shape, no taller than 320 px, such as the one over its text or the one Delete asks about; one that fails gives way to the next the note keeps.
export function image(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>, alt = '') {
	return Option.getOrUndefined(
		Option.map(screen.picture(note), src => screen.pictureFailed(Picture(h, src, {alt}), 'error', src))
	)
}

// The home's address once the rail narrows its notes to one tag, or with none to all of them, as choosing it in place gives.
export function filterHref(tag: Option.Option<TagName>) {
	return StashRoute.Home.href({search: {q: Option.map(tag, found => `#${found}`)}})
}

// The home's address once a tag filters its notes, as applying the tag in place gives.
export function tagHref(screen: StashScreen, tag: TagName) {
	return StashRoute.Home.href({search: {q: Option.some(withTag(screen.searchText, tag))}})
}
