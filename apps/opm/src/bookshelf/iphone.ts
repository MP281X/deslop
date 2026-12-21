import {Array, Function, Option, Predicate, Schema, Struct} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {LOADING, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'

import {chapterList, chapterListPlaceholder, placeOf} from '#library/iphone.ts'
import {CHAPTERS, FILTERS, SECTIONS} from '#library/screen.ts'
import {Reader} from '#reader/iphone.ts'

// One list in every pose. The reader pushes over it so the system edge swipe can return to it.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () => {
			// Until the chapters are read there is nothing to list.
			const waited = screen.waiting ? LOADING : READY
			const read = Option.getOrElse(screen.failure, () => waited)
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
				accent: APP_TINTS.opm[theme.scheme],
				account: screen.accountSignOut,
				detail: {content: Function.constUndefined, read: READY, title: ''},
				list: {
					// Put the picker in the navigation bar. On an open landscape launch the large title can intercept taps below the bar.
					accessory: screen.choose(
						system
							.Picker<never>()
							.prop('label', 'Series')
							.prop('selection', screen.section)
							.prop('modifiers', [
								Modifier.cases.pickerStyle.make({style: 'segmented'}),
								Modifier.cases.fixedSize.make({horizontal: true})
							])
							.children(
								system
									.Slot<never>()
									.prop('name', 'content')
									.children(
										...Array.map(FILTERS, item =>
											system
												.Text<never>()
												.key(item.id)
												.prop('text', item.label)
												.prop('modifiers', [Modifier.cases.tag.make({tag: item.id})])
										)
									)
							),
						'selectionChange',
						payload =>
							Option.map(
								Schema.decodeUnknownOption(Schema.Struct({selection: Schema.NonEmptyString}))(payload),
								Struct.get('selection')
							)
					),
					content: () => chapterList(screen, theme),
					notice: screen.notice,
					place: placeOf(screen, `chapters:${screen.section}`),
					read,
					subtitle: screen.headLine,
					title: CHAPTERS.label,
					// Its first read waits in inset-grouped cover rows matching the real chapter row height.
					waiting: () => chapterListPlaceholder(theme)
				},
				presentation: Predicate.isUndefined(page) ? presentation : undefined,
				retry: screen.retry,
				sections: sectionsOf(SECTIONS, {choose: screen.choose, selected: CHAPTERS.id}),
				single: true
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
			return sized.style(frame(theme)).children(stack)
		})
	})
}
