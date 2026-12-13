import {Array, Option, String} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import {listMessage, searching, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {storedSymbolOfTag, tagRowId} from '#home/screen.ts'
import {failedRow, readingRow, saveRow, unsentRow} from '#notes/iphone.ts'
import type {libraryRow} from '#notes/screen.ts'
import {tagMark, tagSymbol} from '#rules/iphone.ts'

type Home = StashScreen['home']

function entry(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>) {
	if (note.status === 'failed') return failedRow(screen, theme, note)
	if (note.status === 'organizing') return readingRow(screen, theme, note)
	return saveRow(screen, theme, note)
}

// The browsing home: what needs a look, the saves still being read, every ready save newest first under its day, then every tag with its saves, each opening its page.
function browse(screen: StashScreen, theme: Theme, home: Home) {
	const quiet = palettes[theme.scheme].secondary
	const answer = Array.map(home.refused, share => unsentRow(screen, theme, share))
	const days = Array.map(home.days, day =>
		section<never>(
			system,
			`day:${day.key}`,
			day.label,
			Array.map(day.rows, note => entry(screen, theme, note))
		)
	)
	const tags = Array.map(home.tags, tag =>
		row<never>(system, theme, {
			id: tagRowId(tag.name),
			mark: tagMark(theme.scheme, tagSymbol(tag.name, tag.symbol), quiet),
			name: tag.name,
			value: countFormat.format(tag.count)
		})
	)
	return [
		Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
		...days,
		Array.isReadonlyArrayNonEmpty(tags) && section<never>(system, 'tags', 'Tags', tags)
	]
}

// A search lists the tags it names, then the notes it finds, in place of the home; the list stays, so its field keeps the keyboard. What it has found is listed as it comes, with one line under it for a search still reading or one that failed, and a state of its own when it found nothing, never the same blank for waiting and for none.
function results(screen: StashScreen, theme: Theme, home: Home, found: Option.Option.Value<Home['results']>) {
	const named = Array.map(found.tags, match =>
		row<never>(system, theme, {
			id: tagRowId(match.tag),
			mark: tagMark(
				theme.scheme,
				tagSymbol(match.tag, storedSymbolOfTag(home.tags, match.tag)),
				palettes[theme.scheme].secondary
			),
			name: match.tag,
			value: match.line
		})
	)
	const notes = Array.map(found.rows, note => entry(screen, theme, note))
	const listed = Array.isReadonlyArrayNonEmpty(named) || Array.isReadonlyArrayNonEmpty(notes)
	return [
		Array.isReadonlyArrayNonEmpty(named) && section<never>(system, 'named', 'Tags', named),
		// Until the answer lands the list says it is searching, so waiting never reads as no results.
		found.loading && searching<never>(system, theme, 'Searching Notes'),
		found.failed &&
			(listed
				? section<never>(
						system,
						'search-failed',
						'',
						row<never>(system, theme, {
							action: rowAction<never>(
								system,
								{disabled: false, hue: palettes[theme.scheme].accent.stash, label: 'Retry'},
								el => screen.retry(el, 'buttonPress')
							),
							color: palettes[theme.scheme].error,
							id: 'search-failed',
							name: 'Couldn’t search notes'
						})
					)
				: listMessage<never>(system, {
						retry: screen.retry,
						symbol: 'exclamationmark.triangle',
						title: 'Couldn’t Search Notes'
					})),
		Array.isReadonlyArrayNonEmpty(notes) && section<never>(system, 'notes', 'Notes', notes),
		!listed &&
			!found.loading &&
			!found.failed &&
			listMessage<never>(system, {
				symbol: 'magnifyingglass',
				title: `No Results for “${String.trim(screen.searchText)}”`
			})
	]
}

// The home or the search, whichever the field holds. Beside the open detail, the save or tag it shows is selected before any tap; only the rows of the one shown are built.
export function saved(h: PhoneHost, screen: StashScreen, theme: Theme, layout: {readonly beside: boolean}) {
	const home = screen.home
	if (
		Option.isNone(home.results) &&
		Array.isReadonlyArrayEmpty(home.notes) &&
		Array.isReadonlyArrayEmpty(home.refused)
	) {
		return unavailable<never>(system, {cause: 'Share a link to Stash from any app.', symbol: 'tray', title: 'No Saves'})
	}
	return list<never>(system, {
		key: 'home',
		rows: Option.match(home.results, {
			onNone: () => browse(screen, theme, home),
			onSome: found => results(screen, theme, home, found)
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
