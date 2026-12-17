import {Array, Option, Predicate, pipe} from 'effect'

import {noneFor, noneOf} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'

import type {StashScreen} from '#app'

import {tagRowId} from '#home/screen.ts'
import {NO_TAGS, SEARCHING, SEARCH_PROMPT} from '#home/shared.ts'
import {saveRow, tagRow, unsentRow} from '#notes/iphone.ts'

type Home = StashScreen['home']

function tags(screen: StashScreen, theme: Theme, found: Home['tags']) {
	return Array.map(found, tag => tagRow(screen, theme, tag, {id: tagRowId(tag.tag), link: false}))
}

// The home: the shares that need a look, then every save newest first, or every tag when the toolbar switches to them; a search lists the tags it names, then the saves it finds.
function browse(screen: StashScreen, theme: Theme, home: Home) {
	const results = Option.getOrUndefined(home.results)
	if (Predicate.isNotUndefined(results)) {
		const empty = Array.isReadonlyArrayEmpty(results.tags) && Array.isReadonlyArrayEmpty(results.rows)
		return [
			Array.isReadonlyArrayNonEmpty(results.tags) &&
				section<never>(system, 'matching-tags', 'Tags', tags(screen, theme, results.tags), {
					count: results.tags.length
				}),
			Array.isReadonlyArrayNonEmpty(results.rows) &&
				section<never>(
					system,
					'matching-saves',
					Array.isReadonlyArrayNonEmpty(results.tags) ? 'Saves' : '',
					Array.map(results.rows, note => saveRow(screen, theme, note)),
					{count: results.rows.length}
				),
			Predicate.isTagged(results.read, 'Loading') && searching<never>(system, theme, SEARCHING),
			Predicate.isTagged(results.read, 'Failed') &&
				listMessage<never>(system, {symbol: 'exclamationmark.triangle', title: results.read.message}),
			empty &&
				Predicate.isTagged(results.read, 'Ready') &&
				listMessage<never>(system, {symbol: 'magnifyingglass', title: noneFor('saves', screen.searchText)})
		]
	}
	const answer = Array.map(home.refused, share => unsentRow(screen, theme, share))
	return [
		Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
		screen.view === 'tags'
			? section<never>(system, 'tags', '', tags(screen, theme, home.tags))
			: section<never>(
					system,
					'saves',
					'',
					Array.map(home.rows, note => saveRow(screen, theme, note))
				)
	]
}

// The home's list. Beside the open detail, the save or tag it shows is selected before any tap; only the rows of the one shown are built.
export function saved(h: PhoneHost, screen: StashScreen, theme: Theme, layout: ColumnLayout) {
	// A search over a queue of refused shares alone keeps the list and its field, so the query can be cleared.
	if (
		Option.isNone(screen.home.results) &&
		Array.isReadonlyArrayEmpty(screen.home.notes) &&
		Array.isReadonlyArrayEmpty(screen.home.refused)
	) {
		return unavailable<never>(system, {
			cause: 'Share a link to Stash from any app.',
			symbol: 'tray',
			title: noneOf('saves')
		})
	}
	if (Option.isNone(screen.home.results) && screen.view === 'tags' && Array.isReadonlyArrayEmpty(screen.home.tags)) {
		return unavailable<never>(system, {...NO_TAGS, symbol: 'tag'})
	}
	return list<never>(system, {
		key: 'home',
		rows: browse(screen, theme, screen.home),
		search: {host: h, input: screen.searchInput, prompt: SEARCH_PROMPT, query: screen.searchText},
		selection: {
			id: shownItem({
				beside: layout.beside,
				chosen: pipe(
					screen.parent.tag,
					Option.map(tagRowId),
					Option.orElse(() => screen.selection.id)
				),
				opensOn: pipe(
					screen.article,
					Option.map(shown => `save:${shown.note.id}`),
					Option.orElse(() => Option.map(screen.detail, shown => tagRowId(shown.tag)))
				)
			}),
			select: screen.chosen
		}
	})
}
