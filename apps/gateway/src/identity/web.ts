import {Option} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Toolbar} from '@deslop/components/web/controls'
import {Dialog, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'

import type {GatewayScreen} from '#app'

import {MISSING_PAGE, accessProblem} from './screen.ts'

import {replaceDialog} from '#ai-proxy/web.ts'
import {SECTION_TITLES, paneId} from '#home/screen.ts'
import {back, detail, sectionTable, sidebar} from '#home/web.ts'
import {askDialog} from '#people/web.ts'
import {endingDialog} from '#sessions/web.ts'
import {USAGE_WORDS} from '#usage/screen.ts'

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
	// Each page is one table whose rows open their item beside it.
	return Screen(h).children(
		Shell(h, {
			app: 'gateway',
			back: back(screen),
			detail: detail(h, screen),
			detailKey: Option.map(screen.pane, paneId),
			list: {
				content: () => sectionTable(h, screen),
				controls: Toolbar(h, screen.toolbar),
				read: screen.home.sectionReads[screen.section],
				subtitle: screen.section === 'usage' ? USAGE_WORDS.range : undefined,
				title: SECTION_TITLES[screen.section]
			},
			name: 'Gateway',
			notice: Option.getOrUndefined(screen.home.stale),
			retry: screen.retry,
			sidebar: sidebar(screen)
		}),
		replaceDialog(h, screen),
		Dialog(
			h,
			Option.getOrElse(screen.kind === 'directory' ? askDialog(h, screen) : Option.none(), () =>
				endingDialog(h, screen)
			)
		),
		// A failed write first, else a sign-out the server did not confirm, as the iPhone's alerts; else a failed read as the page's notice, with nothing to acknowledge.
		...Option.toArray(
			Option.match(screen.failure, {
				onNone: () =>
					Option.orElse(accountNotice(h, screen.accountSignOut), () =>
						Option.map(screen.problem, found => Notice(h, {text: found.text, tone: 'error'}))
					),
				onSome: found =>
					Option.some(
						failureToast(h, failureAlert({cause: found.cause, dismiss: screen.failureDismiss, title: found.title}))
					)
			})
		)
	)
}
