import {Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {problemScreen} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, sheet, splitPane} from '@deslop/components/web/split'

import type {GatewayScreen} from '#app'
import {GatewayRoute} from '#reads'

import {accessProblem} from './screen.ts'

import {replaceSheet} from '#ai-proxy/web.ts'
import {SECTION_TITLES} from '#home/screen.ts'
import {detail, home} from '#home/web.ts'
import {AskSheet} from '#people/web.ts'
import {EndingSheet} from '#sessions/web.ts'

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
	return h.div.children(
		splitPane(h, {
			app: 'gateway',
			back: Option.map(screen.directory.selected, () => ({
				href: GatewayRoute.Home.href({search: {}}),
				label: 'Gateway',
				press: screen.directory.back,
				symbol: 'lock'
			})),
			beside: true,
			detail: {
				content: () => detail(h, screen),
				read: screen.home.sectionReads[screen.section],
				title: SECTION_TITLES[screen.section]
			},
			detailKey: Option.some(screen.section),
			list: {content: () => home(h, screen), controls: headerActions(h, screen.toolbar), read: READY, title: 'Gateway'},
			notice: Option.getOrUndefined(screen.home.stale),
			retry: screen.retry
		}),
		...Option.toArray(replaceSheet(h, screen)),
		sheet(
			h,
			Option.getOrElse(screen.kind === 'directory' ? AskSheet(h, screen) : Option.none(), () => EndingSheet(h, screen))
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
