import {Option} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import {noneWithin} from '@deslop/components/format'
import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {Empty, Dialog} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell} from '@deslop/components/web/shell'

import type {GatewayScreen} from '#app'

import {MISSING_PAGE, accessProblem} from './screen.ts'

import {replaceDialog} from '#ai-proxy/web.ts'
import {SEARCH_PROMPT, SECTION_SYMBOLS, paneNotice} from '#home/screen.ts'
import {page, sidebar} from '#home/web.ts'
import {askDialog} from '#people/web.ts'
import {endingDialog} from '#sessions/web.ts'
import {usageTable} from '#usage/web.ts'

type WebLeaf = PaneLeaf<View.Input<never>>

// The shared drawing the screen's problem and the account's notice are made of.
const ui = webComponents<never>()

export function Workspace(h: WebHost, screen: GatewayScreen): View.Content<never> {
	if (screen.kind === 'not-found') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			back: screen.back,
			...MISSING_PAGE,
			kind: 'missing'
		})
	}
	if (screen.kind === 'access') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			...accessProblem(screen),
			signOut: screen.canSignOut
				? {pending: screen.accountSignOut.pending, press: screen.accountSignOut.press}
				: undefined
		})
	}
	const breakdown = Option.filter(screen.usage, () => screen.breakdownVisible)
	const overview = screen.section === 'usage' && Option.isNone(screen.found)
	return Screen(h).children(
		Shell(h, {
			account: {...screen.accountSignOut, signIn: screen.authenticate},
			app: 'gateway',
			back: Option.none(),
			beside: overview,
			detail: overview
				? {
						content: () =>
							Option.getOrUndefined(
								Option.map(breakdown, usage =>
									usage.empty
										? Empty(h, {symbol: SECTION_SYMBOLS.usage, title: noneWithin('AI calls', screen.range)})
										: usageTable(h, usage)
								)
							),
						read: screen.home.breakdownRead,
						title: 'Breakdown'
					}
				: undefined,
			list: page(h, screen),
			listKey: screen.section,
			monochromeMarks: true,
			name: 'Gateway',
			notice: paneNotice(screen),
			retry: screen.retry,
			// Keyboard search covers people, sessions, keys and spend, across every page.
			search: screen
				.search(SearchInput(h, {label: SEARCH_PROMPT, placeholder: SEARCH_OR_JUMP}), 'input')
				.attr('name', 'search')
				.value(screen.query),
			sections: sidebar(screen)
		}),
		replaceDialog(h, screen),
		Dialog(
			h,
			Option.getOrElse(screen.kind === 'directory' ? askDialog(h, screen) : Option.none(), () =>
				endingDialog(h, screen)
			)
		),
		// A failed write first, else a sign-out the server did not confirm, as the iPhone's alerts; a failed read is the pane's notice.
		...Option.toArray(
			Option.match(screen.failure, {
				onNone: () => accountNotice(h, screen.accountSignOut),
				onSome: found =>
					Option.some(
						failureToast(h, failureAlert({cause: found.cause, dismiss: screen.failureDismiss, title: found.title}))
					)
			})
		)
	)
}
