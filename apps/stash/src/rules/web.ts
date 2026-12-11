import {Array, Function, Option, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'

import {absenceConfirmed} from './screen.ts'
import type {ruleSections} from './screen.ts'

import type {noteRow} from '#home/screen.ts'

// A note's mark: its thumbnail, else its link's favicon.
export function noteMark(h: WebHost, note: ReturnType<typeof noteRow>) {
	return Option.match(note.picture, {
		onNone: () =>
			pipe(
				note.link,
				Option.flatMap(Option.liftThrowable((found: string) => new URL(found))),
				Option.match({
					onNone: () => LogoTile(h, {symbol: 'link', tint: 'var(--design-secondary)'}),
					onSome: url =>
						LogoTile(h, {
							source: `https://www.google.com/s2/favicons?domain=${url.hostname}&sz=128`,
							tint: 'var(--design-secondary)'
						})
				})
			),
		onSome: src => h.img.class('split-thumb').attrs({alt: '', referrerpolicy: 'no-referrer', src})
	})
}

// A note as a row: its mark, title, and one-line description, opening its original post in a new tab.
export function noteRows(h: WebHost, screen: StashScreen, key: string, notes: readonly ReturnType<typeof noteRow>[]) {
	return Array.map(notes, note =>
		row(h, {
			id: `${key}:${note.id}`,
			link: Option.getOrUndefined(
				Option.map(note.link, href => ({
					href,
					open: (link: ReturnType<typeof RowLink<never>>) => screen.openNote(link, ROW_OPEN, note.id)
				}))
			),
			mark: noteMark(h, note),
			name: note.title,
			subtitle: note.description === '' ? undefined : note.description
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

// A rule as one uniform row: its heading, what it says, and a quiet source line; clicking opens its primary cited note. Every rule would wear the same mark, so none does.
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
			Array.map(lines, line => {
				const primary = Array.head(line.cited)
				const citedLine = pipe(
					line.cited,
					Array.map(note => note.title),
					Array.join(' · ')
				)
				return row(h, {
					id: `${place.key}:${line.key}`,
					link: Option.getOrUndefined(
						Option.flatMap(primary, note =>
							Option.map(note.link, href => ({
								href,
								open: (link: ReturnType<typeof RowLink<never>>) => screen.openNote(link, ROW_OPEN, note.id)
							}))
						)
					),
					name: `${line.title}: ${line.rule}`,
					subtitle: citedLine === '' ? undefined : citedLine,
					wrap: true
				})
			})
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
