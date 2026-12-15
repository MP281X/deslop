import {Function, Option} from 'effect'

import '@deslop/components/web/deploy.css'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {Icon} from '@deslop/components/web'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import {DeployRoute} from '#reads'

import {detail} from '#app-detail/web.ts'
import {exposuresList} from '#exposures/web.ts'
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
			const label = screen.exposuresPage ? 'Resources' : 'Exposures'
			return h.div.children(
				splitPane(h, {
					app: 'deploy',
					back: Option.map(screen.selection.id, () => ({
						href: pageHref(screen, {exposures: screen.exposuresPage}),
						press: screen.selection.back
					})),
					beside: !screen.emptyExposures && PaneRead.is('Ready')(screen.inventoryRead),
					detail: detail(h, screen, directory),
					detailKey: screen.selection.id,
					list: {
						content: () => {
							if (screen.emptyExposures) {
								return h.div
									.class('split-state')
									.attr('role', 'status')
									.children(Icon(h, 'globe', 32), h.p.children('No exposed services'))
							}
							return screen.exposuresPage ? exposuresList(h, screen) : home(h, screen, directory)
						},
						controls: [
							!screen.exposuresPage &&
								rangeControl(h, {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range}),
							h.a
								.class('design-control design-icon-control design-toolbar-symbol')
								.attrs({'aria-label': label, href: pageHref(screen, {exposures: !screen.exposuresPage}), title: label})
								.children(Icon(h, screen.exposuresPage ? 'square.grid.2x2' : 'globe', 20)),
							headerActions(h, accountToolbar(screen))
						],
						read: screen.inventoryRead,
						title: screen.title
					},
					notice: screen.notice,
					retry: screen.retry
				}),

				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
