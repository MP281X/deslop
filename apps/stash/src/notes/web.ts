import {Number, Option, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {PhotoOpen} from '@deslop/components/web/photos'
import {Mark, Picture} from '@deslop/components/web/status'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {noteRow} from '#home/screen.ts'
import {withTag} from '#home/screen.ts'
import type {TagName} from '#notes/contract.ts'
import {NOTE_WORDS} from '#notes/screen.ts'
import {namedSize} from '#notes/shared.ts'
import type {PictureSize} from '#notes/shared.ts'

// A row's picture is one square, so every row keeps one height and the figure one edge however its picture loads.
const THUMBNAIL = {height: 32, width: 32}

// The picture over a note's text: as wide as its column, at one height.
const COVER = {height: 240, width: 1600}

// The tallest a note's picture stands in its text, as an unsized picture does.
const TALLEST = 320

// A note's columns, on the web and in the notes view: its source's mark, title and line, the state word first while it has one; its picture at one size; then when it was saved, as `2 h` or `13 Dec`. Nothing an answer needs is ever dropped: a narrow pane sets the figure under the name.
export const COLUMNS = {
	figure: {end: true, label: 'Saved', width: 'max-content'},
	name: {label: 'Note', width: 'minmax(0, 1fr)'},
	picture: {end: true, label: 'Picture', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export const TRACKS = [COLUMNS.name, COLUMNS.picture, COLUMNS.figure]

// Where a note is from, leading its row: the platform's or site's logo, or its kind's symbol where it has none.
export function sourceLogo(h: WebHost, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	return Mark(h, {
		...(Predicate.hasProperty(note.mark, 'source') && {source: note.mark.source}),
		pale: Predicate.hasProperty(note.mark, 'pale') && note.mark.pale,
		symbol: Predicate.hasProperty(note.mark, 'symbol') ? note.mark.symbol : 'link'
	})
}

// A note's picture in its row at one square size, its fill standing in while it loads; one that fails gives way to the next the note keeps, then to none.
export function thumbnail(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>) {
	return Option.getOrUndefined(
		Option.map(screen.picture(note), src => screen.pictureFailed(Picture(h, src, {size: THUMBNAIL}), 'error', src))
	)
}

// A picture's box at its own shape, no taller than 320 px and narrower with its column, reserved before it loads so the words under it never move.
export function pictureBox(size: PictureSize) {
	const height = Number.min(size.height, TALLEST)
	return {height, width: Number.round((size.width * height) / size.height, 0)}
}

// A note's picture over its text at one height, so its gist never moves while it loads; one that fails gives way to the next the note keeps. Once the article names its shape, the whole picture shows at that height, narrower for a portrait photo; until then it fills the column, cropped, as on the iPhone.
export function cover(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>, markdown: string) {
	return Option.getOrUndefined(
		Option.map(screen.picture(note), src =>
			// A tap opens the viewer on it, turning through the note's other pictures.
			screen
				.viewPicture(PhotoOpen(h, NOTE_WORDS.openPicture(note.title)).key('cover'), 'click', src)
				.children(
					screen.pictureFailed(
						Picture(h, src, {
							alt: note.title,
							size: Option.match(namedSize(markdown, src), {
								onNone: () => COVER,
								onSome: found => ({
									height: COVER.height,
									width: Number.round((found.width * COVER.height) / found.height, 0)
								})
							})
						}),
						'error',
						src
					)
				)
		)
	)
}

// A note's picture at its own shape, no taller than 320 px, such as the one Delete asks about; one that fails gives way to the next the note keeps.
export function image(h: WebHost, screen: StashScreen, note: ReturnType<typeof noteRow>, alt = '') {
	return Option.getOrUndefined(
		Option.map(screen.picture(note), src => screen.pictureFailed(Picture(h, src, {alt}), 'error', src))
	)
}

// The home's address once the rail narrows its notes to one tag, or with none to all of them, as choosing it in place gives.
export function filterHref(tag: Option.Option<TagName>) {
	return StashRoute.Home.href({search: {q: Option.none(), tag}})
}

// The home's address once a tag filters its notes, as applying the tag in place gives.
export function tagHref(screen: StashScreen, tag: TagName) {
	return StashRoute.Home.href({search: {q: Option.some(withTag(screen.searchText, tag)), tag: Option.none()}})
}
