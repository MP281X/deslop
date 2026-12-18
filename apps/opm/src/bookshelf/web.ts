import {Array, Function, Option, Predicate, Struct} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell, navSections} from '@deslop/components/web/shell'

import type {OpmScreen} from '#app'

import {SERIES_NAMES} from '#chapters/contract.ts'
import {CHAPTERS_FAILED, OpmRoute, SECTIONS} from '#library/screen.ts'
import {chapterTable} from '#library/web.ts'
import {ChapterReader} from '#reader/web.ts'

// What the chapters' read stands at: waiting, failed or ready.
function chaptersRead(screen: OpmScreen) {
	if (screen.failed) return PaneRead.Failed({message: CHAPTERS_FAILED})
	if (screen.waiting) return LOADING
	return READY
}

// The chapters of the chosen series in one column, the series a segmented choice in its bar; a chapter opens straight into the reader over them.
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
						content: () => chapterTable(h, screen),
						read: chaptersRead(screen),
						title: SERIES_NAMES[screen.series]
					},
					name: 'OPM',
					notice: screen.notice,
					retry: screen.retry,
					// The series are OPM's sections, each with its count of new chapters.
					sections: navSections(SECTIONS, {
						current: screen.series,
						href: series => OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})),
						line: series => {
							const fresh = Array.countBy(screen.shelves[series], Struct.get('fresh'))
							return {figure: Option.liftPredicate(`${fresh} new`, () => fresh > 0), summary: Option.none()}
						},
						press: series => (el, event) => screen.choose(el, event, () => Option.some(series))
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
