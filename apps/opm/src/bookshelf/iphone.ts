import {Option, Predicate} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {failureAlert} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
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

import {detail, home, placeOf} from '#library/iphone.ts'
import {RESUME, toolbarOf} from '#navigation/screen.ts'
import {Reader} from '#reader/iphone.ts'

// OPM's one screen: the series beside the chapters of the one chosen, and a chapter pushed over them, where the edge swipe goes back.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () => {
			// Until the chapters are read there is nothing to list.
			const waited = screen.waiting ? LOADING : READY
			const read = screen.failed ? PaneRead.Failed({message: 'Couldn’t Load Chapters', retry: true}) : waited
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
				detail: detail(screen, theme, read),
				list: {
					content: layout => home(screen, theme, layout),
					place: placeOf(screen, 'series'),
					read,
					title: 'OPM',
					toolbar: {
						// Resume leads the toolbar as its primary action and opens the chapter to pick up.
						actions: [
							...toolbarOf(screen),
							...Option.toArray(
								Option.map(screen.resume, chapter =>
									Control.cases.Command.make({
										id: RESUME,
										label: chapter.state === 'reading' ? 'Resume' : 'Read',
										nativeSymbol: Option.some('play.fill'),
										primary: true,
										symbol: Option.some('play')
									})
								)
							)
						],
						choose: screen.choose
					}
				},
				presentation: Predicate.isUndefined(page) ? presentation : undefined,
				retry: screen.retry,
				// Each Read or Unread mark plays one haptic once it lands or fails.
				writes: screen.writes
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
											.children(Reader(screen, page))
									),
								'pathChange'
							),
							presentation
						)
			return sized.style(frame(theme.scheme)).children(stack)
		})
	})
}
