import {Array, Option, Predicate} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {listTitle} from '@deslop/components/format'
import {LOADING, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell} from '@deslop/components/web/shell'

import type {OpmScreen} from '#app'

import {CHAPTERS, COVER_SHAPE, FILTERS, SEARCH_CHAPTERS, sectionPath} from '#library/screen.ts'
import {chapterList} from '#library/web.ts'
import {ChapterReader} from '#reader/web.ts'

export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'opm',
				// A chapter has no detail of its own: it opens in the reader, so the chapters take the width.
				back: Option.none(),
				bar: true,
				// Keep the chapters mounted so Back restores their scroll position.
				hidden: Predicate.isNotUndefined(screen.reader),
				list: {
					// Covers stand where they will land, the one being read first and large.
					bones: {rows: 40, tiles: {leads: true, shape: COVER_SHAPE}},
					content: () => chapterList(h, screen),
					// A search spans both series whatever the bar has chosen.
					filters:
						Option.isNone(screen.shelf.found) &&
						TagRail(h, 'Series').children(
							Array.map(FILTERS, filter =>
								screen
									.choose(
										TagLink(h, {
											current: screen.section === filter.id,
											href: sectionPath(filter.id),
											label: filter.label
										}),
										ROW_OPEN,
										() => Option.some(filter.id)
									)
									.key(filter.id)
							)
						),
					// What the chapters' read stands at: failed and why, waiting or ready.
					read: Option.getOrElse(screen.failure, () => (screen.waiting ? LOADING : READY)),
					title: listTitle(CHAPTERS.label, screen.query)
				},
				// Remember the scroll position for each filter.
				listKey: screen.section,
				name: 'OPM',
				// Said only while the chapters are not current: why, or since when.
				notice: screen.staleLine,
				retry: screen.retry,
				search: screen
					.searchInput(SearchInput(h, {label: SEARCH_CHAPTERS, placeholder: SEARCH_OR_JUMP}), 'input')
					.attr('name', 'search')
					.value(screen.query),
				sections: []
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
