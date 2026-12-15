import {Array, Number, Option, String, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {list, meter, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {storedSymbolOfTag, tagRowId} from '#home/screen.ts'
import {saveRow, unsentRow} from '#notes/iphone.ts'
import {tagMark} from '#tags/iphone.ts'
import {tagMarkOf} from '#tags/screen.ts'

type Home = StashScreen['home']

// The browsing home: what needs a look, the saves still being read, every ready save newest first under its day, then every tag with its saves, each opening its page.
function browse(screen: StashScreen, theme: Theme, home: Home, layout: ColumnLayout) {
	const answer = Array.map(home.refused, share => unsentRow(screen, theme, share))
	// A day's saves are counted by their rows, so its header is its date alone, as on the web.
	const days = Array.map(home.days, day =>
		section<never>(
			system,
			`day:${day.key}`,
			day.label,
			Array.map(day.rows, note => saveRow(screen, theme, note, layout))
		)
	)
	const busiest = Array.reduce(home.tags, 1, (most, tag) => Number.max(most, tag.count))
	const tags = Array.map(home.tags, tag =>
		row<never>(system, theme, {
			// The bar in the tag's own tone, so it reads with its mark; VoiceOver says the count the bar draws.
			figures: meter<never>(system, theme.scheme, tag.count / busiest, {
				label: countOf(tag.count, 'save', 'saves'),
				tone: tagMarkOf(tag.name, tag.symbol).tone
			}),
			id: tagRowId(tag.name),
			mark: tagMark(theme.scheme, tag.name, tag.symbol),
			name: tag.name
		})
	)
	return [
		Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
		Array.isReadonlyArrayNonEmpty(tags) && section<never>(system, 'tags', 'Tags', tags),
		...days
	]
}

// A search lists the tags it names, then the notes it finds, in place of the home; the list stays, so its field keeps the keyboard. What it has found is listed as it comes, with one line under it for a search still reading or one that failed, and a state of its own when it found nothing, never the same blank for waiting and for none.
function results(
	screen: StashScreen,
	theme: Theme,
	home: Home,
	found: Option.Option.Value<Home['results']>,
	layout: ColumnLayout
) {
	const named = Array.map(found.tags, match =>
		row<never>(system, theme, {
			id: tagRowId(match.tag),
			mark: tagMark(theme.scheme, match.tag, storedSymbolOfTag(home.tags, match.tag)),
			name: match.tag,
			value: match.line
		})
	)
	const notes = Array.map(found.rows, note => saveRow(screen, theme, note, layout))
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
							action: rowAction<never>(system, {disabled: false, label: 'Retry'}, el =>
								screen.retry(el, 'buttonPress')
							),
							color: iphonePalettes[theme.scheme].error,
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
export function saved(h: PhoneHost, screen: StashScreen, theme: Theme, layout: ColumnLayout) {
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
		meterRows: true,
		rows: Option.match(home.results, {
			onNone: () => browse(screen, theme, home, layout),
			onSome: found => results(screen, theme, home, found, layout)
		}),
		search: {host: h, input: screen.searchInput, prompt: 'Search Notes', query: screen.searchText},
		selection: {
			id: shownItem({
				beside: layout.beside,
				chosen: screen.selection.id,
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
