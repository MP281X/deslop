import {Array, Option, Predicate} from 'effect'

import {couldNotLoad, noneFor, noneYetOf} from '@deslop/components/format'
import {linkRow, list, section, verdictRow} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'

import type {StashScreen} from '#app'

import {noteRowId} from './screen.ts'

import {SEARCHING, SECTIONS} from '#home/shared.ts'
import {noteListRow, unsentRow} from '#notes/iphone.ts'
import {NOTES, TAGS, filterBy} from '#notes/screen.ts'

type Results = Option.Option.Value<StashScreen['home']['results']>

// What a search found: the tags the word being typed names, each a tap from filtering by it, then the notes it finds.
function searched(screen: StashScreen, theme: Theme, results: Results) {
	return [
		Array.isReadonlyArrayNonEmpty(results.tags) &&
			section<never>(
				system,
				'tags',
				TAGS,
				Array.map(results.tags, tag =>
					linkRow<never>(
						system,
						theme,
						{id: `tag:${tag}`, label: filterBy(tag), match: screen.matchText, name: `#${tag}`, opens: 'inside'},
						el => screen.applyTag(el, 'buttonPress', tag)
					)
				)
			),
		Array.isReadonlyArrayNonEmpty(results.rows) &&
			section<never>(
				system,
				'found',
				NOTES,
				Array.map(results.rows, note => noteListRow(screen, theme, note))
			),
		Predicate.isTagged(results.read, 'Loading') &&
			Array.isReadonlyArrayEmpty(results.rows) &&
			searching<never>(system, theme, SEARCHING),
		Predicate.isTagged(results.read, 'Failed') &&
			listMessage<never>(system, {
				cause: results.read.cause,
				symbol: STATE_SYMBOLS.failed,
				title: couldNotLoad(results.read.noun)
			}),
		Array.isReadonlyArrayEmpty(results.rows) &&
			Array.isReadonlyArrayEmpty(results.tags) &&
			Predicate.isTagged(results.read, 'Ready') &&
			listMessage<never>(system, {symbol: STATE_SYMBOLS.search, title: noneFor('notes', screen.searchText)})
	]
}

// The home's list, folded or beside the open note: its verdict, always first and opening what needs a look under it, then the shares still on their way and every note newest first; a search keeps the verdict and lists what it found below it. Beside the detail, the note it shows is selected before any tap.
export function saved(screen: StashScreen, theme: Theme, layout: ColumnLayout) {
	const look = [
		...Array.map(screen.home.look.notes, note => noteListRow(screen, theme, note, {look: true})),
		...Array.map(screen.home.look.shares, share => unsentRow(screen, theme, share))
	]
	const rows = [
		...Array.map(screen.home.sending, share => unsentRow(screen, theme, share)),
		...Array.map(screen.home.rows, note => noteListRow(screen, theme, note))
	]
	return list<never>(system, {
		key: 'home',
		rows: [
			section<never>(system, 'verdict', '', [
				verdictRow<never>(system, theme, {
					expanded: screen.home.lookOpen,
					toggle: el => screen.toggleLook(el, 'buttonPress'),
					verdict: screen.home.verdict
				}),
				...(screen.home.lookOpen && !screen.home.verdict.ok ? look : [])
			]),
			...Option.match(screen.home.results, {
				onNone: () => [
					// None yet only when Stash holds nothing at all: notes that all need a look sit under the verdict.
					Array.isReadonlyArrayEmpty(screen.home.notes) && Array.isReadonlyArrayEmpty(screen.home.sending)
						? listMessage<never>(system, {
								cause: 'Share a link or photo to Stash from any app.',
								symbol: SECTIONS[0].symbol,
								title: noneYetOf('notes')
							})
						: section<never>(system, 'notes', '', rows)
				],
				onSome: results => searched(screen, theme, results)
			})
		],
		selection: {
			id: shownItem({
				beside: layout.beside,
				chosen: screen.selection.id,
				opensOn: Option.map(screen.article, shown => noteRowId(shown.note.id))
			}),
			select: screen.chosen
		}
	})
}
