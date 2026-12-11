import {Array, Option} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {Leaf} from '@deslop/components/native/pane'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import type {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'

import {ReaderReady} from '#activities/iphone.ts'
import {detail, home} from '#library/iphone.ts'
import {toolbarOf} from '#navigation/screen.ts'
import {Reader} from '#reader/iphone.ts'

// OPM's one screen: the series beside the chapters of the one chosen, and a chapter pushed over them, where the edge swipe goes back.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.opm, scheme})
		return Option.getOrElse(shellProblem(h, ui, screen), () => {
			// Until the chapters are read there is nothing to list.
			const read: PaneRead = {
				loading: screen.waiting,
				problem: screen.failed ? Option.some('Couldn’t Load Chapters') : Option.none(),
				retry: true
			}
			const page: OpmScreen['reader'] = screen.reader
			// The page's size is the screen's, so a fold or a rotation keeps the place.
			const frame = page === undefined ? h.view : screen.readerLayout(h.view, 'layout')
			const sized = page === undefined ? frame : screen.selection.back(frame, 'accessibilityEscape')
			const presentation =
				// A turn whose place could not be saved is the system's alert, once per failed write.
				overlay(h, system, {
					sheet: Option.getOrUndefined(
						Option.map(screen.saveAlert, cause =>
							failureAlert<Leaf<never>>({cause, dismiss: screen.saveSeen, title: 'Couldn’t Save Your Place'})
						)
					)
				}) ?? accountAlert<never>(system, screen.accountSignOut)
			const pane = splitPane<never>(h, system, {
				detail: detail(screen, scheme, read),
				list: {
					content: layout => home(screen, scheme, layout),
					read,
					title: 'OPM',
					toolbar: {actions: Array.filter(toolbarOf(screen), action => action.id === 'sign-out'), choose: screen.choose}
				},
				presentation: page === undefined ? presentation : undefined,
				retry: screen.retry,
				// Each Read or Unread mark plays one haptic once it lands or fails.
				writes: screen.writes
			})
			// The stack is there to push a chapter. Without one it would hold the split alone, and a cold launch on a folded Duo would draw nothing until a resize.
			const stack =
				page === undefined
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
												.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
												.children(Reader(screen, page))
										),
									'pathChange'
								),
								presentation
							)
			return sized.style(NATIVE_STYLES[scheme].frame).children(stack)
		})
	})
}
