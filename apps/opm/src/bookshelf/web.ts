import {Array, Function, Option, Predicate} from 'effect'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, splitPane} from '@deslop/components/web/split'

import type {OpmScreen} from '#app'

import {OpmRoute} from '#library/screen.ts'
import {detail, home} from '#library/web.ts'
import {LEAVE_SERIES, toolbarOf} from '#navigation/screen.ts'
import {ReaderPage} from '#reader/web.ts'

// What the chapters' read stands at: waiting, failed, empty or ready.
function chaptersRead(screen: OpmScreen) {
	if (screen.failed) return PaneRead.Failed({message: 'Couldn’t load chapters', retry: true})
	if (screen.waiting) return LOADING
	if (Array.isReadonlyArrayEmpty(screen.shelves.manga) && Array.isReadonlyArrayEmpty(screen.shelves.webcomic)) {
		return PaneRead.Failed({message: 'No chapters', retry: false})
	}
	return READY
}

// OPM's one screen: the series beside the chapters of the one chosen, and a chapter filling the screen once opened.
export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const read = chaptersRead(screen)
			const toolbar = {actions: toolbarOf(screen), choose: screen.choose}
			return h.div.children(
				// Keep the chapter list mounted so Back restores its scroll position.
				h.div
					.key('library')
					.attr('hidden', Predicate.isUndefined(screen.reader) ? undefined : '')
					.children(
						splitPane(h, {
							back: Option.map(screen.directory.selection, () => ({
								href: OpmRoute.print(OpmRoute.Library({params: {}, search: {}})),
								press: (el, event) => screen.choose(el, event, () => Option.some(LEAVE_SERIES))
							})),
							detail: detail(h, screen, read),
							// Opening the reader clears the native selection. The hidden web list still owns focus and scroll.
							detailKey: Option.some(screen.series),
							list: {content: () => home(h, screen), controls: [headerActions(h, toolbar)], read, title: 'OPM'},
							notice: Option.getOrUndefined(Option.map(screen.saveAlert, issue => `${issue.title}. ${issue.cause}`)),
							retry: screen.retry,
							workspace: 'opm'
						}).attr('data-opm', '')
					),
				Predicate.isNotUndefined(screen.reader) && ReaderPage(h, screen, screen.reader),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
