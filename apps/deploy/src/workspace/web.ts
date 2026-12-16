import {Array, Function, Option, Predicate} from 'effect'

import '@deslop/components/web/deploy.css'
import {appMarks} from '@deslop/components/marks'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {Icon} from '@deslop/components/web'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, splitPane} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'
import {DeployRoute, isDetail} from '#reads'

import {detail} from '#app-detail/web.ts'
import {exposuresList} from '#exposures/web.ts'
import {Monitor} from '#home/screen.ts'
import {caption} from '#home/view.ts'
import {home} from '#home/web.ts'
import {accountToolbar, directoryOf} from '#machine/web.ts'

// A sidebar page's address.
function pageHref(options: {readonly exposures: boolean}) {
	return DeployRoute.print(
		DeployRoute.Home({search: {page: options.exposures ? Option.some('exposures' as const) : Option.none()}})
	)
}

// Deploy's one screen: the machine and every workload over the last hour, beside the one chosen.
export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const directory = directoryOf(screen)
			const service = isDetail(screen.parent)
				? Array.findFirst(screen.list, item => Option.contains(screen.parent.search.app, item.id))
				: Option.none()
			const listSymbol = screen.exposuresPage ? 'globe' : 'square.grid.2x2'
			const label = screen.exposuresPage ? 'Resources' : 'Exposures'
			const board = Option.getOrUndefined(directory.board)
			const machine = Option.getOrUndefined(screen.machine)
			return Monitor(h, {
				key: 'monitor',
				props: {first: board?.first ?? 0},
				view: state =>
					h.div.children(
						splitPane(h, {
							app: 'deploy',
							back: Option.map(screen.selection.id, () => ({
								href: DeployRoute.print(screen.parent),
								label: Option.match(service, {
									onNone: () => (screen.exposuresPage ? 'Exposures' : 'Resources'),
									onSome: item => item.title
								}),
								press: screen.selection.back,
								symbol: Option.isSome(service) ? 'server.rack' : listSymbol
							})),
							beside: screen.exposuresPage && !screen.emptyExposures && PaneRead.is('Ready')(screen.inventoryRead),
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
									return screen.exposuresPage ? exposuresList(h, screen) : home(h, screen, directory, state)
								},
								controls: [
									!screen.exposuresPage &&
										Predicate.isNotUndefined(machine) &&
										caption(h, screen, machine, directory.board, state),
									h.a
										.class('design-control design-icon-control design-toolbar-symbol')
										.attrs({'aria-label': label, href: pageHref({exposures: !screen.exposuresPage}), title: label})
										.children(Icon(h, screen.exposuresPage ? 'square.grid.2x2' : 'globe', 20)),
									headerActions(h, accountToolbar(screen))
								],
								lead: LogoTile(h, {pixel: true, source: appMarks.deploy}),
								read: screen.inventoryRead,
								title: screen.title
							},
							notice: screen.notice,
							retry: screen.retry
						}),

						...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
					)
			})
		},
		onSome: Function.identity
	})
}
