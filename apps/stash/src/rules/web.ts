import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {countOf} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'

import {absenceConfirmed} from './screen.ts'
import type {ruleSections} from './screen.ts'

import type {noteRow} from '#home/screen.ts'

const QUIET = 'var(--design-secondary)'

// What a note is, drawn here and never fetched from another site: a photo, a note without a link, or its site's initial.
function fallbackMark(h: WebHost, note: ReturnType<typeof noteRow>) {
	return Option.match(note.fallback.initial, {
		onNone: () => LogoTile(h, {symbol: note.fallback.symbol, tint: QUIET}),
		onSome: initial =>
			h.span
				.class('design-tile')
				.attr('aria-hidden', 'true')
				.style({'--tile-tint': QUIET, fontSize: '13px', fontWeight: '600'})
				.children(initial)
	})
}

// A note's mark: its picture over what it is, so a picture that can't load, offline among them, leaves the fallback showing rather than a broken image.
export function noteMark(h: WebHost, note: ReturnType<typeof noteRow>) {
	return Option.match(note.picture, {
		onNone: () => fallbackMark(h, note),
		onSome: src =>
			h.span
				.attr('aria-hidden', 'true')
				.style({display: 'grid', flex: 'none'})
				.children(
					h.span.style({display: 'flex', gridArea: '1 / 1'}).children(fallbackMark(h, note)),
					h.img
						.class('split-thumb')
						.style({gridArea: '1 / 1', zIndex: '1'})
						.attrs({alt: '', decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer', src})
				)
	})
}

// A note as a row, on the web and beside search_notes alike: its mark, title, and one-line description.
export function noteLine(
	h: WebHost,
	note: ReturnType<typeof noteRow>,
	options: {
		readonly action?: View.Input<never>
		readonly color?: string | undefined
		readonly id: string
		readonly link?: Parameters<typeof row<never>>[1]['link']
		readonly value?: string | undefined
	}
) {
	return row(h, {
		...options,
		mark: noteMark(h, note),
		name: note.title,
		subtitle: note.description === '' ? undefined : note.description
	})
}

// Each note's row opening its original post in a new tab.
export function noteRows(h: WebHost, screen: StashScreen, key: string, notes: readonly ReturnType<typeof noteRow>[]) {
	return Array.map(notes, note =>
		noteLine(h, note, {
			id: `${key}:${note.id}`,
			link: Option.getOrUndefined(
				Option.map(note.link, href => ({
					href,
					open: (link: ReturnType<typeof RowLink<never>>) => screen.openNote(link, ROW_OPEN, note.id)
				}))
			)
		})
	)
}

// The detail's one centred line, said only once the notes are read; until then it waits, or says their read failed with Retry.
function unavailable(screen: StashScreen, line: string) {
	return {
		content: Function.constUndefined,
		read: absenceConfirmed(screen.shownRead) ? {...READY, problem: Option.some(line)} : screen.shownRead,
		title: ''
	} satisfies ColumnOptions<never>
}

// A rule as one uniform row: its heading, what it says, and under it each note it cites as its own link. Every rule would wear the same mark, so none does.
function rules(
	h: WebHost,
	screen: StashScreen,
	place: {readonly key: string; readonly title: string},
	lines: ReturnType<typeof ruleSections>['added']
) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		section(
			h,
			place.key,
			place.title,
			Array.map(lines, line =>
				h.div
					.key(`${place.key}:${line.key}`)
					.class('split-row')
					.attrs({'data-wrap': '', role: 'listitem'})
					.children(
						h.span.class('split-row-label').children(
							h.span.class('split-labels').children(
								h.span.class('split-name').children(`${line.title}: ${line.rule}`),
								Array.isReadonlyArrayNonEmpty(line.cited) &&
									h.span.class('split-row-line').children(
										...pipe(
											line.cited,
											// Each cited note is its own link to the original post, or its title where it has none.
											Array.map(note =>
												Option.match(note.link, {
													onNone: () => h.span.key(note.id).children(note.title),
													onSome: href =>
														screen.openNote(
															RowLink(h, Option.some(href)).key(note.id).children(note.title),
															ROW_OPEN,
															note.id
														)
												})
											),
											Array.intersperse(' · ')
										)
									)
							)
						)
					)
			)
		)
	)
}

// The detail beside or over the list: the tag chosen, else the one the rules changed in last, its rules added and rewritten over the range, then the rest of its page and its notes.
export function detail(h: WebHost, screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () => unavailable(screen, 'No rules yet'),
		onSome: found => {
			// A tag in the route that no note carries.
			if (Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailable(screen, 'Not found')
			}
			return {
				content: () =>
					list(h, {
						key: `rules:${found.tag}`,
						rows: [
							rules(h, screen, {key: 'added', title: 'Added'}, found.added),
							rules(h, screen, {key: 'changed', title: 'Changed'}, found.changed),
							rules(h, screen, {key: 'rest', title: 'Rules'}, found.rest),
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								section(h, 'notes', 'Notes', noteRows(h, screen, 'note', found.notes))
						]
					}),
				read: screen.pageRead,
				subtitle: countOf(found.notes.length, 'note', 'notes'),
				title: found.tag
			}
		}
	})
}
