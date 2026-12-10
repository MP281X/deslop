import {Function, Option} from 'effect'

import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import {DeployRoute} from '#reads'

import {detail} from '#app-detail/web.ts'
import {dialogSheet} from '#exposures/web.ts'
import {accountToolbar, directoryOf, home} from '#machine/web.ts'

// Deploy's one screen: the machine's CPU over the range and every service beside the one chosen.
export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>({hue: hues.deploy})
	return Option.match(shellProblem(h, ui, screen, Option.none()), {
		onNone: () => {
			const directory = directoryOf(screen)
			return h.div.children(
				splitPane(h, {
					back: Option.map(screen.selection.id, () => ({
						href: DeployRoute.print(DeployRoute.Home({search: {range: Option.some(screen.range)}})),
						press: screen.selection.back
					})),
					detail: detail(h, screen, directory),
					list: {
						content: () => home(h, screen, directory),
						controls: [
							rangeControl(h, {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range}),
							headerActions(h, accountToolbar(screen))
						],
						// Until the inventory is read there is nothing to list.
						read: Option.isSome(screen.machine)
							? READY
							: {...READY, loading: !screen.inventoryFailed, problem: screen.listStatus, retry: true},
						title: 'Deploy'
					},
					retry: screen.retry
				}),
				dialogSheet(h, screen),
				...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
