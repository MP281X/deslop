import {Array, Option, String} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {storedSymbolOfTag, tagRowId} from '#home/screen.ts'
import {failedRow, noteLink, readingRow, unsentRow} from '#notes/iphone.ts'
import {tagMark, tagSymbol} from '#rules/iphone.ts'

// The home: what needs him, the saves still being read, the newest saves, then every tag with its saves, each opening its page. Beside the open detail, the tag it shows is selected before any tap.
export function saved(h: PhoneHost, screen: StashScreen, scheme: Scheme, layout: {readonly beside: boolean}) {
	const quiet = palettes[scheme].secondary
	const home = screen.home
	if (
		Option.isNone(home.results) &&
		Array.isReadonlyArrayEmpty(home.notes) &&
		Array.isReadonlyArrayEmpty(home.refused)
	) {
		return unavailable<never>(system, {cause: 'Share a link to Stash from any app.', symbol: 'tray', title: 'No Saves'})
	}
	const answer = [
		...Array.map(home.refused, share => unsentRow(screen, scheme, share)),
		...Array.map(home.failed, note => failedRow(screen, scheme, note))
	]
	const reading = Array.map(home.reading, note => readingRow(scheme, note))
	const recent = Array.map(home.recent, note => noteLink(screen, scheme, note, `recent:${note.id}`))
	const tags = Array.map(home.tags, tag =>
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
		rows: Option.match(home.results, {
			onNone: () => [
				Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
				Array.isReadonlyArrayNonEmpty(reading) && section<never>(system, 'reading', 'Reading', reading),
				Array.isReadonlyArrayNonEmpty(recent) && section<never>(system, 'recent', 'Recent', recent),
				Array.isReadonlyArrayNonEmpty(tags) && section<never>(system, 'tags', 'Tags', tags)
			],
			onSome: found => {
				const named = Array.map(found.tags, match =>
					row<never>(system, {
						id: tagRowId(match.tag),
						mark: tagMark(scheme, tagSymbol(match.tag, storedSymbolOfTag(home.tags, match.tag)), quiet),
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
						unavailable<never>(system, {
							symbol: found.failed ? 'exclamationmark.triangle' : 'magnifyingglass',
							title: found.failed ? 'Couldn’t Search Notes' : `No Results for “${String.trim(screen.searchText)}”`
						})
							.key('none')
							.prop('modifiers', [Modifier.cases.listRowBackground.make({color: '#00000000'})])
				]
			}
		}),
		search: {host: h, input: screen.searchInput, prompt: 'Search Notes', query: screen.searchText},
		selection: {
			id: shownItem({
				beside: layout.beside,
				chosen: screen.selection.id,
				opensOn: Option.map(screen.detail, shown => tagRowId(shown.tag))
			}),
			select: screen.chosen
		}
	})
}
