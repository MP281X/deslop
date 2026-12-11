import {Array, Option, String} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {noteRow, organizingOf, storedSymbolOfTag, tagRowId} from '#home/screen.ts'
import {failedNoteRow, noteLink, noteState, tagMark, tagSymbol} from '#rules/iphone.ts'

// The home: what needs him, then every tag with its symbol and its saves, each opening its page.
export function saved(h: PhoneHost, screen: StashScreen, scheme: Scheme) {
	const error = palettes[scheme].error
	const quiet = palettes[scheme].secondary
	const answer = [
		...Option.toArray(
			Option.map(screen.actionProblem, problem =>
				row<never>(system, {
					color: error,
					id: 'problem',
					mark: tagMark(scheme, 'exclamationmark.triangle', error),
					name: problem
				})
			)
		),
		// Shares Stash has not taken yet; they are sent again by themselves.
		...Array.map(screen.home.refused, share =>
			row<never>(system, {
				color: error,
				id: `share:${share.id}`,
				mark: tagMark(scheme, 'square.and.arrow.up', error),
				name: share.text
			})
		),
		// A saved post whose read failed offers Retry, Open link, and Delete.
		...Array.map(screen.home.failed, note => failedNoteRow(screen, scheme, note))
	]
	const reading = Array.map(organizingOf(screen.home.notes), note =>
		noteState(scheme, noteRow(note), 'Reading', Option.some(quiet))
	)
	const tags = Array.map(screen.home.tags, tag =>
		row<never>(system, {
			id: tagRowId(tag.name),
			mark: tagMark(scheme, tagSymbol(tag.name, tag.symbol), quiet),
			name: tag.name,
			value: countFormat.format(tag.count)
		})
	)
	return list<never>(system, {
		key: 'home',
		// A search lists the tags it names, then the notes it finds, in place of the home; the list stays, so its field keeps the keyboard.
		rows: Option.match(screen.home.results, {
			onNone: () => [
				Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
				Array.isReadonlyArrayNonEmpty(reading) && section<never>(system, 'reading', '', reading),
				Array.isReadonlyArrayNonEmpty(tags) && section<never>(system, 'tags', '', tags)
			],
			onSome: found => {
				const named = Array.map(found.tags, match =>
					row<never>(system, {
						id: tagRowId(match.tag),
						mark: tagMark(scheme, tagSymbol(match.tag, storedSymbolOfTag(screen.home.tags, match.tag)), quiet),
						name: match.tag,
						value: match.line
					})
				)
				const notes = Array.map(found.rows, note => noteLink(screen, scheme, note, `note:${note.id}`))
				return [
					Array.isReadonlyArrayNonEmpty(named) && section<never>(system, 'named', 'Tags', named),
					Array.isReadonlyArrayNonEmpty(notes) && section<never>(system, 'notes', 'Notes', notes),
					!found.loading &&
						Array.isReadonlyArrayEmpty(named) &&
						Array.isReadonlyArrayEmpty(notes) &&
						system
							.Unavailable<never>()
							.key('none')
							.prop(
								'title',
								found.failed ? 'Couldn’t Search Notes' : `No Results for “${String.trim(screen.searchText)}”`
							)
							.prop('systemImage', found.failed ? 'exclamationmark.triangle' : 'magnifyingglass')
							.prop('modifiers', [Modifier.cases.listRowBackground.make({color: '#00000000'})])
				]
			}
		}),
		search: {host: h, input: screen.searchInput, prompt: 'Search Notes', query: screen.searchText},
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
