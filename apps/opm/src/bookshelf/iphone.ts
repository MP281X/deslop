import {Function, Option, Predicate} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'

import {SERIES_NAMES} from '#chapters/contract.ts'
import {chapterList, placeOf, seriesTabs} from '#library/iphone.ts'
import {CHAPTERS_FAILED} from '#library/screen.ts'
import {Reader} from '#reader/iphone.ts'

// OPM's one screen: the chosen series' chapters, newest first, one column folded or open under the series' tabs and search, and a chapter pushed over them full-screen, where the edge swipe goes back.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () => {
			// Until the chapters are read there is nothing to list.
			const waited = screen.waiting ? LOADING : READY
			const read = screen.failed ? PaneRead.Failed({message: CHAPTERS_FAILED, retry: false}) : waited
			const page: OpmScreen['reader'] = screen.reader
			// The page's size is the screen's, so a fold or a rotation keeps the place.
			const view = Predicate.isUndefined(page) ? h.view : screen.readerLayout(h.view, 'layout')
			const sized = Predicate.isUndefined(page) ? view : screen.selection.back(view, 'accessibilityEscape')
			const presentation =
				// A turn whose place could not be saved is the system's alert, once per failed write.
				overlay(h, system, {
					sheet: Option.getOrUndefined(
						Option.map(screen.saveAlert, issue => failureAlert({...issue, dismiss: screen.saveSeen}))
					)
				}) ?? accountAlert<never>(system, screen.accountSignOut)
			const pane = splitPane<never>(h, system, {
				detail: {content: Function.constUndefined, read: READY, title: ''},
				list: {
					content: () => chapterList(screen, theme),
					notice: screen.notice,
					place: placeOf(screen, `chapters:${screen.series}`),
					read,
					title: screen.chapters.empty ? 'OPM' : SERIES_NAMES[screen.series],
					toolbar: {actions: screen.profile, choose: screen.choose}
				},
				presentation: Predicate.isUndefined(page) ? presentation : undefined,
				retry: screen.retry,
				search: {input: screen.searchInput, prompt: 'Chapter number or name', query: screen.query},
				single: true,
				tabs: seriesTabs(screen)
			})
			// The stack is there to push a chapter. Without one it would hold the split alone, and a cold launch on a folded Duo would draw nothing until a resize.
			const stack = Predicate.isUndefined(page)
				? pane
				: system
						.Host<never>()
						.key('host')
						.style({flex: 1})
						.children(
							screen.readerPath(
								system
									.Navigation<never>()
									.key('pages')
									// The chapter is the stack's top page, so the system's edge swipe pops it and goes back.
									.prop('path', [page.id])
									.children(
										pane,
										system
											.Slot<never>()
											.key('chapter')
											.prop('name', 'destination')
											.prop('extraProps', {value: page.id})
											.children(Reader(screen, theme.scheme, page))
									),
								'pathChange'
							),
							presentation
						)
			return sized.style(frame(theme.scheme)).children(stack)
		})
	})
}
