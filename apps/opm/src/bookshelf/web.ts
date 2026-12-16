import {Array, Function, Option, Predicate} from 'effect'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {splitPane} from '@deslop/components/web/split'

import type {OpmScreen} from '#app'

import {OpmRoute} from '#library/screen.ts'
import {chapterDetail, chapterList, seriesPages} from '#library/web.ts'
import {LEAVE_CHAPTER} from '#navigation/screen.ts'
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

// OPM's one screen: a series' chapters beside the chapter shown, which opens on the one to pick up, and a chapter filling the screen once opened.
export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const read = chaptersRead(screen)
			return h.div.children(
				// Keep the chapter list mounted so Back restores its scroll position.
				h.div
					.key('library')
					.attr('hidden', Predicate.isUndefined(screen.reader) ? undefined : '')
					.children(
						splitPane(h, {
							app: 'opm',
							back: Option.liftPredicate(
								{
									href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(screen.series)}})),
									label: 'Chapters',
									press: (el, event) => screen.choose(el, event, () => Option.some(LEAVE_CHAPTER)),
									symbol: 'book.closed.fill' as const
								},
								() => screen.preview.chosen
							),
							beside: Option.isSome(screen.preview.chapter),
							detail: chapterDetail(h, screen, read),
							detailKey: Option.map(screen.preview.chapter, chapter => chapter.data.id),
							list: chapterList(h, screen, read),
							notice: Option.getOrUndefined(Option.map(screen.saveAlert, issue => `${issue.title}. ${issue.cause}`)),
							pages: seriesPages(screen),
							retry: screen.retry
						}).attr('data-opm', '')
					),
				Predicate.isNotUndefined(screen.reader) && ReaderPage(h, screen, screen.reader),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
