import {Option, Predicate} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'

import {chapterGrid, seriesItems} from '#library/iphone.ts'
import {Reader} from '#reader/iphone.ts'

// One grid in every pose, under the sidebar that chooses the series. The reader pushes over both, so the system's edge swipe returns to them.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () => {
			const page: OpmScreen['reader'] = screen.reader
			// The page's size is the screen's, so a fold or a rotation keeps the place.
			const view = Predicate.isUndefined(page) ? h.view : screen.readerLayout(h.view, 'layout')
			const sized = Predicate.isUndefined(page) ? view : screen.selection.back(view, 'accessibilityEscape')
			// A page read out of reach is kept and sent later, so only the account ever asks for an answer here.
			const presentation = accountAlert<never>(system, screen.accountSignOut)
			const shelf = sidebarPage<never>(h, system, {
				accent: APP_TINTS.opm[theme.scheme],
				account: screen.accountSignOut,
				items: seriesItems(screen),
				main: () => chapterGrid(screen, theme),
				open: screen.chooseSeries,
				over: Predicate.isUndefined(page) ? presentation : undefined,
				selected: screen.section,
				theme
			})
			// The stack is there to push a chapter. Without one it would hold the grid alone, and a cold launch on a folded Duo would draw nothing until a resize.
			const stack = Predicate.isUndefined(page)
				? shelf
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
										shelf,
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
			return sized.style(frame(theme)).children(stack)
		})
	})
}
