import {MutableRef, Option, Predicate, Schema, Struct} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {Modifier} from '@deslop/components/native/modifiers'
import type {PhoneHost} from '@deslop/components/native/pane'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {paneProblem} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {OpmScreen} from '#app.ts'
import type {OpmReads} from '#reads.ts'

import {ReaderSize} from '#chapters/screen.ts'
import {chapterGrid, seriesItems} from '#library/iphone.ts'
import {Reader} from '#reader/iphone.ts'

// The chapter drawn last: its page stays as it was while the stack slides it away.
const drawn = MutableRef.make(Option.none<{readonly id: string; readonly view: ReturnType<typeof Reader>}>())

// One grid in every pose, under the sidebar that chooses the series. The reader pushes over both, so the system's edge swipe returns to them.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () => {
			const page: OpmScreen['reader'] = screen.reader
			// The page's size is the screen's, so a fold or a rotation keeps the place. It is measured under the shelf too: measured only as a chapter opens, the pages would stand as the last fold had them and then scroll to the kept one.
			const view = screen.readerLayout(h.view, 'layout', payload =>
				Option.map(Schema.decodeUnknownOption(Schema.Struct({layout: ReaderSize}))(payload), Struct.get('layout'))
			)
			const chapter = Predicate.isUndefined(page)
				? MutableRef.get(drawn)
				: MutableRef.setAndGet(drawn, Option.some({id: page.id, view: Reader(screen, page)}))
			const sized = Predicate.isUndefined(page) ? view : screen.selection.back(view, 'accessibilityEscape')
			// A page read out of reach is kept and sent later, so only the account ever asks for an answer here.
			const presentation = accountAlert<never>(system, screen.accountSignOut)
			const shelf = sidebarPage({
				accent: APP_TINTS.opm[theme.scheme],
				account: screen.accountSignOut,
				main: chapterGrid(screen, theme),
				// The page already says it in full.
				notice: Option.filter(screen.notice, () => Option.isNone(paneProblem(screen.read))),
				retry: screen.retry,
				sidebar: {items: seriesItems(screen), open: screen.chooseSeries, selected: screen.section}
			})
			// The same stack stands with and without a chapter, so the grid behind it is never built again and keeps its place.
			const stack = system
				.Host<never>()
				.key('host')
				.style({flex: 1})
				.children(
					screen.readerLeft(
						system
							.Navigation<never>()
							.key('pages')
							// The chapter is the stack's top page, so the system's edge swipe pops it and goes back.
							.prop('path', Predicate.isUndefined(page) ? [] : [page.id])
							.children(
								// The shelf finds the camera's strip only in the whole screen, not in what a safe area leaves of it.
								system
									.Group<never>()
									.key('shelf')
									.prop('modifiers', [Modifier.cases.ignoreSafeArea.make({})])
									.children(shelf),
								Option.getOrUndefined(
									Option.map(chapter, shown =>
										system
											.Slot<never>()
											.key('chapter')
											.prop('name', 'destination')
											.prop('extraProps', {value: shown.id})
											.children(shown.view)
									)
								)
							),
						'pathChange',
						// The swipe that leaves no page on the stack.
						Schema.decodeUnknownOption(Schema.Struct({path: Schema.Tuple([])}))
					),
					presentation
				)
			return sized.style(frame(theme)).children(stack)
		})
	})
}
