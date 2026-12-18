import {Option} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {StashScreen} from '#app'

import {PAGES, SEARCH_PROMPT, SECTIONS, TAG_SEARCH_PROMPT} from '#home/shared.ts'
import {article} from '#notes/iphone.ts'
import {detail} from '#rules/iphone.ts'
import {saved} from '#saved/iphone.ts'

export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(frame(theme)).children(
				splitPane<never>(h, system, {
					// Sign out waits for a pending write.
					account: {...screen.accountSignOut, pending: screen.pending || screen.accountSignOut.pending},
					// The chosen save, else the newest the list selects, else a tag's page.
					detail:
						Option.isNone(screen.detail) && (screen.articleOpen || Option.isSome(screen.article))
							? article(screen, theme)
							: detail(screen, theme),
					list: {
						content: layout => saved(screen, theme, layout),
						notice: screen.saved,
						noun: 'notes',
						place: `stash:${screen.accountGeneration}:${screen.view}`,
						read: screen.notesRead,
						title: PAGES[screen.view]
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
					// The bar's search searches the page shown: saves by their words or a #tag, tags by name.
					search: {
						input: screen.searchInput,
						prompt: screen.view === 'tags' ? TAG_SEARCH_PROMPT : SEARCH_PROMPT,
						query: screen.searchText
					},
					sections: sectionsOf(SECTIONS, {choose: screen.choosePage, selected: screen.view}),
					writes: screen.writes
				})
			)
		)
	})
}
