import {Array, Option, Predicate, pipe} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, opensMark, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'

import type {StashScreen} from '#app'

import {tagRowId} from '#home/screen.ts'
import {highlighted, pile, saveRow, unsentRow} from '#notes/iphone.ts'

type Home = StashScreen['home']

// A tag: its newest pictures stacked before its name, opening its page.
function tagRow(screen: StashScreen, theme: Theme, found: Home['tags'][number], layout: ColumnLayout) {
	const mark = Array.isReadonlyArrayEmpty(found.previews)
		? system
				.Image<never>()
				.prop('systemName', 'tag')
				.prop('modifiers', [SECONDARY, Modifier.cases.frame.make({width: Option.some(34)})])
		: pile(screen, found.previews)
	if (Option.isSome(screen.home.results)) {
		const key = tagRowId(found.tag)
		return system
			.Stack<never>()
			.key(key)
			.prop('spacing', 10)
			.prop('modifiers', [
				Modifier.cases.rowAnchor.make({key}),
				Modifier.cases.tag.make({tag: key}),
				Modifier.cases.contentShape.make({shape: 'rectangle'})
			])
			.children(mark, highlighted(screen, theme, found.tag, 'body', 2))
	}
	return row<never>(system, theme, {
		action: !layout.beside && opensMark<never>(system, 'inside'),
		id: tagRowId(found.tag),
		mark,
		name: found.tag
	})
}

// The home: what needs a look, then every save newest first, or every tag when the toolbar switches to them.
function browse(screen: StashScreen, theme: Theme, home: Home, layout: ColumnLayout) {
	const results = Option.getOrUndefined(home.results)
	if (Predicate.isNotUndefined(results)) {
		const empty = Array.isReadonlyArrayEmpty(results.tags) && Array.isReadonlyArrayEmpty(results.rows)
		return [
			Array.isReadonlyArrayNonEmpty(results.tags) &&
				section<never>(
					system,
					'matching-tags',
					'Tags',
					Array.map(results.tags, found => tagRow(screen, theme, found, layout))
				),
			Array.isReadonlyArrayNonEmpty(results.rows) &&
				section<never>(
					system,
					'matching-saves',
					Array.isReadonlyArrayNonEmpty(results.tags) ? 'Saves' : '',
					Array.map(results.rows, note => saveRow(screen, theme, note, layout))
				),
			Predicate.isTagged(results.read, 'Loading') && searching<never>(system, theme, 'Searching…'),
			Predicate.isTagged(results.read, 'Failed') &&
				listMessage<never>(system, {symbol: 'exclamationmark.triangle', title: results.read.message}),
			empty &&
				Predicate.isTagged(results.read, 'Ready') &&
				listMessage<never>(system, {symbol: 'magnifyingglass', title: `No Results for “${screen.searchText}”`})
		]
	}
	const answer = Array.map(home.refused, share => unsentRow(screen, theme, share))
	return [
		Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
		screen.view === 'tags'
			? section<never>(
					system,
					'tags',
					'',
					Array.map(home.tags, found => tagRow(screen, theme, found, layout))
				)
			: section<never>(
					system,
					'saves',
					'',
					Array.map(home.rows, note => saveRow(screen, theme, note, layout))
				)
	]
}

// The home's list. Beside the open detail, the save or tag it shows is selected before any tap; only the rows of the one shown are built.
export function saved(h: PhoneHost, screen: StashScreen, theme: Theme, layout: ColumnLayout) {
	if (Array.isReadonlyArrayEmpty(screen.home.notes) && Array.isReadonlyArrayEmpty(screen.home.refused)) {
		return unavailable<never>(system, {cause: 'Share a link to Stash from any app.', symbol: 'tray', title: 'No Saves'})
	}
	if (Option.isNone(screen.home.results) && screen.view === 'tags' && Array.isReadonlyArrayEmpty(screen.home.tags)) {
		return unavailable<never>(system, {cause: 'Tags appear once Stash reads a save.', symbol: 'tag', title: 'No Tags'})
	}
	return list<never>(system, {
		key: 'home',
		rows: browse(screen, theme, screen.home, layout),
		search: {host: h, input: screen.searchInput, prompt: 'Search saves or #tag', query: screen.searchText},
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
