import {Array, Function, Option} from 'effect'

import '@deslop/components/web/deploy.css'
import type {Press} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import {DeployRoute} from '#reads'

import {detail} from '#app-detail/web.ts'
import {dialogSheet, exposuresList} from '#exposures/web.ts'
import {home} from '#home/web.ts'
import {accountToolbar, directoryOf} from '#machine/web.ts'

// A sidebar page's address, over the range on screen.
function pageHref(screen: DeployScreen, options: {readonly exposures: boolean}) {
	return DeployRoute.print(
		DeployRoute.Home({
			search: {
				page: options.exposures ? Option.some('exposures' as const) : Option.none(),
				range: Option.some(screen.range)
			}
		})
	)
}

// Deploy's one screen: the machine's CPU over the range and every service beside the one chosen.
export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const directory = directoryOf(screen)
			return h.div.children(
				splitPane(h, {
					app: 'deploy',
					back: Option.map(screen.selection.id, () => ({
						href: pageHref(screen, {exposures: screen.exposuresPage}),
						press: screen.selection.back
					})),
					beside: true,
					detail: detail(h, screen, directory),
					detailKey: screen.selection.id,
					list: {
						content: () => (screen.exposuresPage ? exposuresList(h, screen) : home(h, screen, directory)),
						controls: [
							!screen.exposuresPage &&
								rangeControl(h, {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range}),
							headerActions(h, accountToolbar(screen))
						],
						read: screen.inventoryRead,
						title: screen.title
					},
					notice: PaneRead.is('Failed')(screen.inventoryRead) ? undefined : Option.getOrUndefined(screen.listStatus),
					pages: Array.map([false, true], exposures => ({
						count: exposures ? Option.liftPredicate(screen.exposures.length, count => count > 0) : Option.none(),
						current: screen.exposuresPage === exposures,
						href: pageHref(screen, {exposures}),
						label: exposures ? 'Exposures' : 'Overview',
						mark: Option.none(),
						press: Option.some<Press>((el, event) => screen.page(el, event, exposures)),
						share: Option.none(),
						symbol: Option.some(exposures ? 'globe' : 'server.rack')
					})),
					retry: screen.retry
				}),
				dialogSheet(h, screen),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
