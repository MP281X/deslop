import {Function, Option} from 'effect'

import '@deslop/components/web/deploy.css'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import {DeployRoute} from '#reads'

import {detail} from '#app-detail/web.ts'
import {dialogSheet} from '#exposures/web.ts'
import {home} from '#home/web.ts'
import {accountToolbar} from '#machine/web.ts'

// Deploy's one screen: the machine's CPU over the range and every service beside the one chosen.
export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () =>
			h.div.children(
				splitPane(h, {
					app: 'deploy',
					back: Option.map(screen.selection.id, () => ({
						href: DeployRoute.print(DeployRoute.Home({search: {range: Option.some(screen.range)}})),
						press: screen.selection.back
					})),
					// The machine is the default detail, so wherever the list has room the machine stands beside it.
					beside: true,
					detail: detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () => home(h, screen),
						controls: [
							rangeControl(h, {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range}),
							headerActions(h, accountToolbar(screen))
						],
						read: screen.inventoryRead,
						title: 'Deploy'
					},
					notice: PaneRead.is('Failed')(screen.inventoryRead) ? undefined : Option.getOrUndefined(screen.listStatus),
					retry: screen.retry
				}),
				dialogSheet(h, screen),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			),
		onSome: Function.identity
	})
}
