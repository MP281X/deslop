import {Option} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {StashScreen} from '#app'

import {PAGES, SEARCH_PROMPT, TAG_SEARCH_PROMPT} from '#home/shared.ts'
import {article} from '#notes/iphone.ts'
import {detail} from '#rules/iphone.ts'
import {saved} from '#saved/iphone.ts'

export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(frame(theme.scheme)).children(
				splitPane<never>(h, system, {
					// The chosen save, else the newest the list selects, else a tag's page.
					detail:
						Option.isNone(screen.detail) && (screen.articleOpen || Option.isSome(screen.article))
							? article(screen, theme)
							: detail(screen, theme),
					list: {
						content: layout => saved(screen, theme, layout),
						notice: screen.saved,
						noun: 'saves',
						place: `stash:${screen.accountGeneration}:${screen.view}`,
						read: screen.notesRead,
						title: PAGES[screen.view],
						toolbar: screen.account
					},
					presentation:
						overlay(h, system, {
							sheet: Option.getOrUndefined(
								Option.map(screen.actionProblem, cause =>
									failureAlert({cause, dismiss: screen.dismissProblem, title: 'Couldn’t complete the action'})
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
					tabs: {
						choose: screen.choosePage,
						items: [
							{id: 'saves', label: PAGES.saves, symbol: 'doc.text'},
							{id: 'tags', label: PAGES.tags, symbol: 'tag'}
						],
						selected: screen.view
					},
					writes: screen.writes
				})
			)
		)
	})
}
