import {Array, Option, Predicate} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {listTitle} from '@deslop/components/format'
import {LOADING, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {SearchInput, SegmentButton, Segmented} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'

import type {OpmScreen} from '#app'

import {CHAPTERS, FILTERS, SEARCH_CHAPTERS, SECTIONS, sectionPath} from '#library/screen.ts'
import {chapterList} from '#library/web.ts'
import {ChapterReader} from '#reader/web.ts'

export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'opm',
				// A chapter has no detail of its own: it opens in the reader, so the list takes the width.
				back: Option.none(),
				// Keep the chapter list mounted so Back restores its scroll position.
				hidden: Predicate.isNotUndefined(screen.reader),
				list: {
					// Its first read waits as a group header over cover-led rows that fold to two lines when narrow.
					bones: {head: true, mark: true, twoLine: true},
					content: () => chapterList(h, screen),
					// Search spans both series regardless of the list filter.
					controls:
						Option.isNone(screen.shelf.found) &&
						Segmented(h, 'Series').children(
							Array.map(FILTERS, filter =>
								screen.choose(
									SegmentButton(h, {current: screen.section === filter.id, label: filter.label}),
									'click',
									() => Option.some(filter.id)
								)
							)
						),
					lead: Mark(h, {symbol: CHAPTERS.symbol}),
					// What the chapters' read stands at: failed and why, waiting or ready.
					read: Option.getOrElse(screen.failure, () => (screen.waiting ? LOADING : READY)),
					subtitle: screen.headLine,
					title: listTitle(CHAPTERS.label, screen.query)
				},
				// Remember the scroll position for each filter.
				listKey: screen.section,
				name: 'OPM',
				notice: screen.notice,
				retry: screen.retry,
				search: screen
					.searchInput(SearchInput(h, {label: SEARCH_CHAPTERS, placeholder: SEARCH_OR_JUMP}), 'input')
					.attr('name', 'search')
					.value(screen.query),
				sections: navSections(SECTIONS, {
					current: CHAPTERS.id,
					href: sectionPath,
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
		)
	)
}
