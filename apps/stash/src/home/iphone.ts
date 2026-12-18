import {Option} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {countFormat} from '@deslop/components/format'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {StashScreen} from '#app'

import {SEARCH_PROMPT, SECTIONS} from '#home/shared.ts'
import {article} from '#notes/iphone.ts'
import {saved} from '#saved/iphone.ts'

// Stash's one section, its notes, under the bottom bar's section menu and search, the open note beside or over it.
export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(frame(theme)).children(
				splitPane<never>(h, system, {
					// Sign out waits for a pending write.
					account: {...screen.accountSignOut, pending: screen.pending || screen.accountSignOut.pending},
					detail: article(screen, theme),
					list: {
						content: layout => saved(screen, theme, layout),
						notice: screen.saved,
						noun: 'notes',
						place: `stash:${screen.accountGeneration}:notes`,
						read: screen.notesRead,
						subtitle: screen.home.headLine,
						subtitled: true,
						title: SECTIONS[0].label
					},
					presentation:
						overlay(h, system, {
							sheet: Option.getOrUndefined(
								Option.map(screen.actionProblem, cause =>
									failureAlert({cause, dismiss: screen.dismissProblem, title: ACTION_FAILED})
								)
							)
						}) ?? accountAlert<never>(system, screen.accountSignOut),
					retry: screen.retry,
					// The bar's search finds notes by any word, `#tag` or `from:site`.
					search: {input: screen.searchInput, prompt: SEARCH_PROMPT, query: screen.searchText},
					sections: sectionsOf(SECTIONS, {
						choose: screen.section,
						line: () => ({
							figure: Option.some(countFormat.format(screen.home.notes.length)),
							summary: Option.some(screen.home.headLine)
						}),
						selected: SECTIONS[0].id
					}),
					writes: screen.writes
				})
			)
		)
	})
}
