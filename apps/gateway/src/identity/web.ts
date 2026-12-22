import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Dialog, UndoToast} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'

import type {GatewayScreen} from '#app'

import {MISSING_PAGE, accessProblem} from './screen.ts'

import {replaceDialog} from '#ai-proxy/web.ts'
import {paneNotice} from '#home/screen.ts'
import {directory, spending} from '#home/web.ts'
import {askDialog} from '#people/web.ts'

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
	return Screen(h).children(
		Shell(h, {
			account: {...screen.accountSignOut, signIn: screen.authenticate},
			app: 'gateway',
			back: Option.none(),
			bar: true,
			beside: true,
			detail: spending(h, screen),
			detailKey: Option.none(),
			list: directory(h, screen),
			listAtEnd: true,
			monochromeMarks: true,
			name: 'Gateway',
			notice: Option.getOrUndefined(paneNotice(screen)),
			retry: screen.retry,
			sections: []
		}),
		replaceDialog(h, screen),
		...Array.map(Option.toArray(screen.kind === 'directory' ? askDialog(h, screen) : Option.none()), asked =>
			Dialog(h, asked)
		),
		// A failed write first, else a sign-out the server did not confirm, as the iPhone's alerts, else what was just revoked, which Undo brings back; a failed read is the pane's notice.
		...Option.toArray(
			Option.match(screen.failure, {
				onNone: () =>
					Option.orElse(accountNotice(h, screen.accountSignOut), () =>
						Option.map(screen.undo, offer => UndoToast(h, offer))
					),
				onSome: found =>
					Option.some(
						failureToast(h, failureAlert({cause: found.text, dismiss: screen.failureDismiss, title: found.title}))
					)
			})
		)
	)
}
