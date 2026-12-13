import {Array, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {countOf} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {StashScreen} from '#app'

import {absenceConfirmed} from './screen.ts'
import type {ruleSections} from './screen.ts'

import type {noteRow} from '#home/screen.ts'
import {sourceIcon, thumbnail} from '#notes/web.ts'

// A note as a row, on the web and beside search_notes alike: its mark, title, and one-line description.
export function noteLine(
	h: WebHost,
	note: ReturnType<typeof noteRow>,
	options: {
		readonly action?: View.Input<never>
		readonly color?: string | undefined
		readonly id: string
		readonly link?: Parameters<typeof row<never>>[1]['link']
		readonly mark?: View.Input<never>
		readonly value?: string | undefined
	}
) {
	return row(h, {
		...options,
		mark: options.mark ?? sourceIcon(h, note),
		name: note.title,
		subtitle: note.description === '' ? undefined : note.description
	})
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
								...Array.map(line.cited, note => {
									const mark = sourceIcon(h, note)
									return Option.match(note.link, {
										onNone: () => h.span.key(note.id).class('stash-citation').children(mark, note.title),
										onSome: href =>
											screen.openNote(
												RowLink(h, Option.some(href))
													.key(note.id)
													.class('stash-citation')
													.attrs({'aria-label': `Open ${note.title} on ${note.mark.label}`, rel: 'noreferrer'})
													.children(mark, h.span.children(note.title), Icon(h, 'arrow.up.right', 12)),
												ROW_OPEN,
												note.id
											)
									})
								})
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
								section(
									h,
									'notes',
									'Notes',
									Array.map(found.notes, note =>
										noteLine(h, note, {
											id: `note:${note.id}`,
											link: Option.getOrUndefined(
												Option.map(note.link, href => ({
													href,
													open: (link: ReturnType<typeof RowLink<never>>) => screen.openNote(link, ROW_OPEN, note.id)
												}))
											),
											mark: thumbnail(h, screen, note)
										})
									)
								)
						]
					}),
				read: screen.pageRead,
				subtitle: countOf(found.notes.length, 'note', 'notes'),
				title: found.tag
			}
		}
	})
}
