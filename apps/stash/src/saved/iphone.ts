import {Array, Option, Predicate, pipe} from 'effect'

import {noneFor, noneOf} from '@deslop/components/format'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'

import type {StashScreen} from '#app'

import {tagRowId} from '#home/screen.ts'
import {NO_TAGS, SEARCHING} from '#home/shared.ts'
import {saveRow, tagRow, unsentRow} from '#notes/iphone.ts'

type Home = StashScreen['home']

function tags(screen: StashScreen, theme: Theme, found: Home['tags']) {
	return Array.map(found, tag => tagRow(screen, theme, tag, tagRowId(tag.tag)))
}

// What a search found on the page shown: the tags it names on the tags page, the saves it finds on the saves page.
function searched(screen: StashScreen, theme: Theme, results: NonNullable<Option.Option.Value<Home['results']>>) {
	if (screen.view === 'tags') {
		return [
			Array.isReadonlyArrayNonEmpty(results.tags)
				? section<never>(system, 'matching-tags', '', tags(screen, theme, results.tags))
				: listMessage<never>(system, {symbol: 'magnifyingglass', title: noneFor('tags', screen.searchText)})
		]
	}
	return [
		Array.isReadonlyArrayNonEmpty(results.rows) &&
			section<never>(
				system,
				'matching-saves',
				'',
				Array.map(results.rows, note => saveRow(screen, theme, note))
			),
		Predicate.isTagged(results.read, 'Loading') && searching<never>(system, theme, SEARCHING),
		Predicate.isTagged(results.read, 'Failed') &&
			listMessage<never>(system, {symbol: 'exclamationmark.triangle', title: results.read.message}),
		Array.isReadonlyArrayEmpty(results.rows) &&
			Predicate.isTagged(results.read, 'Ready') &&
			listMessage<never>(system, {symbol: 'magnifyingglass', title: noneFor('saves', screen.searchText)})
	]
}

// The page the tab bar shows: the shares that need a look, then every save newest first, or every tag; a search narrows the page to what it finds.
function browse(screen: StashScreen, theme: Theme, home: Home) {
	const results = Option.getOrUndefined(home.results)
	if (Predicate.isNotUndefined(results)) return searched(screen, theme, results)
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
export function saved(screen: StashScreen, theme: Theme, layout: ColumnLayout) {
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
