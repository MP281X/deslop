import {Array, Option} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/pane'
import type {PaneRead} from '@deslop/components/native/pane'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'

import {ReaderReady} from '#activities/iphone.ts'
import {detail, home} from '#library/iphone.ts'
import {toolbarOf} from '#navigation/screen.ts'
import {Reader} from '#reader/iphone.ts'

// OPM's one screen: the series with the chapters over the range beside the chapters of the one chosen, and a chapter filling the screen once opened.
export function OpmDirectory(h: PhoneHost, screen: OpmScreen) {
	return NativeTheme<never, AtomRegistry.AtomRegistry | OpmReads>(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.opm, scheme, system})
		return Option.getOrElse(shellProblem(h, ui, screen, Option.none()), () => {
			// Until the chapters are read there is nothing to list.
			const read: PaneRead = {
				loading: screen.waiting,
				problem: screen.failed ? Option.some('Couldn’t load chapters') : Option.none(),
				retry: true
			}
			// The page's size is the screen's: it does not change as the bars come and go.
			const page: OpmScreen['reader'] = screen.reader
			return h.view.style(NATIVE_STYLES[scheme].frame).children(
				page === undefined
					? splitPane<never>(h, system, {
							detail: detail(screen, scheme, read),
							list: {
								content: () => home(h, screen, scheme),
								read,
								title: 'OPM',
								toolbar: {
									actions: Array.filter(toolbarOf(screen), action => action.id === 'sign-out'),
									choose: screen.choose
								}
							},
							retry: screen.retry
						})
					: screen
							.readerLayout(h.view.key('reader').style({flex: 1}), 'layout')
							.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
							.children(Reader(h, screen, page, scheme)),
				...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)),
				updateBar(h, system)
			)
		})
	})
}
