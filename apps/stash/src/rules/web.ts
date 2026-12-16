import {Array, Effect, Function, Option} from 'effect'

import {Mount, Component} from 'effect/ui'

import {countOf} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {breaks} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'

import {absenceConfirmed} from './screen.ts'
import type {ruleSections} from './screen.ts'

import {sourceIcon} from '#notes/web.ts'
import {entry} from '#saved/web.ts'

// The detail's one centred line, said only once the notes are read; until then it waits, or says their read failed with Retry.
function unavailable(screen: StashScreen, line: string) {
	return {
		content: Function.constUndefined,
		read: absenceConfirmed(screen.shownRead) ? PaneRead.Failed({message: line, retry: false}) : screen.shownRead,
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
				Row.Root(h, {key: `${place.key}:${line.key}`}).children(
					Row.Content(h).children(
						LogoTile(h, {symbol: 'doc.text', tint: colors.ink3}),
						Row.Labels(h).children(
							Row.Title(h, {text: `${line.title}: ${line.rule}`, wrap: true}),
							...Array.map(line.cited, note => {
								const mark = sourceIcon(h, note)
								return Option.match(note.link, {
									onNone: () =>
										h.span
											.key(note.id)
											.class('stash-citation')
											.style({...breaks, gap: '8px', minHeight: '44px'})
											.children(mark, note.title),
									onSome: href =>
										screen.openNote(
											RowLink(h, Option.some(href))
												.key(note.id)
												.class('stash-citation')
												.style({...breaks, gap: '8px', minHeight: '44px'})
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

// Back can remount a tag’s notes after its page finishes loading. Leave focus alone if the user moved on.
const ReturnedNote = Mount.make('Stash/ReturnedNote', {}, (node: unknown) =>
	Effect.sync(() => {
		if (node instanceof HTMLElement) {
			if (
				node.ownerDocument.activeElement === node.ownerDocument.body ||
				node.ownerDocument.activeElement?.matches('[data-back]') === true
			) {
				node.querySelector('a')?.focus()
			}
		}
		return Component.noop
	})
)

// The detail beside or over the list: the tag chosen, else the one the rules changed in last, its saves, then the rules learned from them.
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
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								section(
									h,
									'notes',
									'',
									Array.map(found.notes, note => {
										const row = entry(h, screen, note)
										return Option.contains(screen.returned, note.id) ? row.onMount(ReturnedNote({})) : row
									})
								),
							rules(h, screen, {key: 'added', title: 'Added'}, found.added),
							rules(h, screen, {key: 'changed', title: 'Changed'}, found.changed),
							rules(h, screen, {key: 'rest', title: 'Rules'}, found.rest)
						]
					}),
				lead: Icon(h, 'tag', 16),
				read: screen.pageRead,
				subtitle: countOf(found.notes.length, 'save', 'saves'),
				title: found.tag
			}
		}
	})
}
