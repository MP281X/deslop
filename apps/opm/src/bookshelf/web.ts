import {Array, Function, Option, Predicate} from 'effect'

import {noneYetOf} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Toolbar} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'

import type {OpmScreen} from '#app'

import {chapterTable, seriesFilter} from '#library/web.ts'
import {ChapterReader} from '#reader/web.ts'

// What the chapters' read stands at: waiting, failed, empty or ready.
function chaptersRead(screen: OpmScreen) {
	if (screen.failed) return PaneRead.Failed({message: 'Couldn’t load chapters', retry: false})
	if (screen.waiting) return LOADING
	if (Array.isReadonlyArrayEmpty(screen.shelves.manga) && Array.isReadonlyArrayEmpty(screen.shelves.webcomic)) {
		return PaneRead.Failed({message: noneYetOf('chapters'), retry: false})
	}
	return READY
}

// The chapters of the chosen series in one column, the series a segmented choice in its bar; a chapter opens straight into the reader over them.
export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () =>
			Screen(h).children(
				Shell(h, {
					app: 'opm',
					// A chapter has no detail of its own: it opens in the reader, so the list takes the width.
					back: Option.none(),
					// Keep the chapter list mounted so Back restores its scroll position.
					hidden: Predicate.isNotUndefined(screen.reader),
					list: {
						content: () => chapterTable(h, screen),
						controls: Toolbar(h, {actions: screen.profile, choose: screen.choose}),
						filters: seriesFilter(h, screen),
						read: chaptersRead(screen),
						title: 'OPM'
					},
					name: 'OPM',
					notice:
						screen.notice ??
						Option.getOrUndefined(Option.map(screen.saveAlert, issue => `${issue.title}. ${issue.cause}`)),
					retry: screen.retry
				}).key('library'),
				Predicate.isNotUndefined(screen.reader) && ChapterReader(h, screen, screen.reader),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			),
		onSome: Function.identity
	})
}
