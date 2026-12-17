import {Function, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Toolbar} from '@deslop/components/web/controls'
import {Dialog} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Shell} from '@deslop/components/web/shell'

import type {GatewayScreen} from '#app'

import {accessProblem} from './screen.ts'

import {replaceDialog} from '#ai-proxy/web.ts'
import {SECTION_TITLES} from '#home/screen.ts'
import {pages, sectionTable} from '#home/web.ts'
import {askDialog} from '#people/web.ts'
import {endingDialog} from '#sessions/web.ts'

type WebLeaf = PaneLeaf<View.Input<never>>

// The shared drawing the screen's problem and the account's notice are made of.
const ui = webComponents<never>()

export function Workspace(h: WebHost, screen: GatewayScreen): View.Content<never> {
	if (screen.kind === 'not-found') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			back: screen.back,
			cause: 'Nothing is at this link.',
			kind: 'missing',
			title: 'Not Found'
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
	// Each page is one table whose rows act in place; nothing opens beside it.
	return h.div.children(
		Shell(h, {
			app: 'gateway',
			back: Option.none(),
			detail: {content: Function.constUndefined, read: READY, title: ''},
			detailKey: Option.none(),
			list: {
				content: () => sectionTable(h, screen),
				controls: Toolbar(h, screen.toolbar),
				read: screen.home.sectionReads[screen.section],
				title: SECTION_TITLES[screen.section]
			},
			name: 'Gateway',
			notice: Option.getOrUndefined(screen.home.stale),
			pages: pages(screen),
			retry: screen.retry
		}),
		replaceDialog(h, screen),
		Dialog(
			h,
			Option.getOrElse(screen.kind === 'directory' ? askDialog(h, screen) : Option.none(), () =>
				endingDialog(h, screen)
			)
		),
		...Option.toArray(
			accountNotice(
				h,
				Option.orElse(screen.accountSignOut.problem, () =>
					pipe(
						screen.failure,
						Option.orElse(() => screen.problem),
						Option.map(Struct.get('text'))
					)
				)
			)
		)
	)
}
