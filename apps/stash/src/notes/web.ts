import {Option, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture} from '@deslop/components/web/status'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute, queryParam} from '#reads'

import type {noteRow} from '#home/screen.ts'
import type {TagName} from '#notes/contract.ts'

// A save's columns, on the web and in the notes view: its mark, title and who posted it; its state where it needs a look; the day it was saved where the column has room.
export const COLUMNS = {
	name: {label: 'Save', width: 'minmax(0, 1fr)'},
	// Where a rule stands on its tag's page, as "2 of 14".
	place: {end: true, label: 'Place', width: 'max-content'},
	saved: {end: true, label: 'Saved', optional: true, width: 'max-content'},
	state: {label: 'State', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

// A save's source: its logo, or its kind's symbol where the site has none.
export function sourceLogo(h: WebHost, note: ReturnType<typeof noteRow>) {
	return Mark(h, {
		...(Predicate.hasProperty(note.mark, 'source') && {source: note.mark.source}),
		pale: Predicate.hasProperty(note.mark, 'pale') && note.mark.pale,
		symbol: Predicate.hasProperty(note.mark, 'symbol') ? note.mark.symbol : 'link'
	})
}

// A save's mark: its picture cropped square, or its source's while it has none or the picture fails, so every row starts on one edge.
export function noteMark(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>) {
	return Option.match(screen.picture(note), {
		onNone: () => sourceLogo(h, note),
		onSome: src => Mark(h, {failed: (el, event) => screen.pictureFailed(el, event, src), picture: src})
	})
}

// A save's picture at its own shape, no taller than 320 px, such as the cover over its page or the one Delete asks about; one that fails gives way to the next the save keeps.
export function image(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>, alt = '') {
	return Option.getOrUndefined(
		Option.map(screen.picture(note), src => screen.pictureFailed(Picture(h, src, {alt}), 'error', src))
	)
}

// A tag's address keeps the search and range, as opening it in place does.
export function tagHref(screen: StashScreen, tag: TagName) {
	return StashRoute.Tag.href({
		params: {tag},
		search: {q: queryParam(screen.searchText), range: Option.some(screen.home.range)}
	})
}
