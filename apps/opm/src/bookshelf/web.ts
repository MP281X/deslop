import {Function, Option, Predicate} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {listTitle} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'

import type {OpmScreen} from '#app'

import {CHAPTERS_FAILED, SEARCH_CHAPTERS, SECTIONS, newOf, sectionPath} from '#library/screen.ts'
import {chapterList} from '#library/web.ts'
import {ChapterReader} from '#reader/web.ts'

// What the chapters' read stands at: waiting, failed or ready.
function chaptersRead(screen: OpmScreen) {
	if (screen.failed) return PaneRead.Failed({message: CHAPTERS_FAILED})
	if (screen.waiting) return LOADING
	return READY
}

// The section's chapters in one column: both series on the home, the chapter to pick up pinned first, then what is new, then the rest; a chapter opens straight into the reader over them. The sidebar's sections count what is new, and the bar's search finds a chapter of either series.
export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () =>
			Screen(h).children(
				Shell(h, {
					account: {...screen.accountSignOut, signIn: screen.authenticate},
					app: 'opm',
					// A chapter has no detail of its own: it opens in the reader, so the list takes the width.
					back: Option.none(),
					// Keep the chapter list mounted so Back restores its scroll position.
					hidden: Predicate.isNotUndefined(screen.reader),
					list: {
						content: () => chapterList(h, screen),
						lead: Mark(h, {symbol: sectionOf(SECTIONS, screen.section).symbol}),
						read: chaptersRead(screen),
						subtitle: screen.headLine,
						title: listTitle(sectionOf(SECTIONS, screen.section).label, screen.query)
					},
					// Each section returns to where it was last left; Back from the reader keeps the section, so its place.
					listKey: screen.section,
					name: 'OPM',
					notice: screen.notice,
					retry: screen.retry,
					// The same search the iPhone's bar sends: a chapter of either series by number, name or series.
					search: screen
						.searchInput(SearchInput(h, {label: SEARCH_CHAPTERS, placeholder: SEARCH_OR_JUMP}), 'input')
						.attr('name', 'search')
						.value(screen.query),
					// Each section with its count of new chapters, always in its place.
					sections: navSections(SECTIONS, {
						current: screen.section,
						href: sectionPath,
						line: section => ({figure: newOf(screen.shelves, section), summary: Option.none()}),
						press: section => (el, event) => screen.choose(el, event, () => Option.some(section))
					})
				}).key('library'),
				Predicate.isNotUndefined(screen.reader) && ChapterReader(h, screen, screen.reader),
				...Option.toArray(
					Option.match(screen.saveAlert, {
						onNone: () => accountNotice(h, screen.accountSignOut),
						onSome: issue => Option.some(failureToast(h, failureAlert({...issue, dismiss: screen.saveSeen})))
					})
				)
			),
		onSome: Function.identity
	})
}
