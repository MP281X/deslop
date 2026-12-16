import {Array, Function, Option} from 'effect'

import '@deslop/components/web/deploy.css'
import {appMarks} from '@deslop/components/marks'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {Icon} from '@deslop/components/web'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {RowLink, ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, splitPane, type NavPage} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'
import {DeployRoute, Page, isDetail} from '#reads'

import {PAGES, pageSearch} from './screen.ts'

import {detail} from '#app-detail/web.ts'
import {exposuresList} from '#exposures/web.ts'
import {home} from '#home/web.ts'
import {accountToolbar, directoryOf, machinePage} from '#machine/web.ts'

export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const directory = directoryOf(screen)
			const service = isDetail(screen.parent)
				? Array.findFirst(screen.list, item => Option.contains(screen.parent.search.app, item.id))
				: Option.none()
			const pages = Array.map(
				Page.literals,
				id =>
					({
						count: Option.none(),
						current: screen.page === id,
						href: DeployRoute.print(DeployRoute.Home({search: {page: pageSearch(id)}})),
						id,
						label: PAGES[id].label,
						mark: Option.none(),
						press: Option.some((el, event) => screen.showPage(el, event, id)),
						share: Option.none(),
						symbol: Option.some(PAGES[id].symbol),
						tint: Option.none()
					}) satisfies NavPage & {id: Page}
			)
			const page =
				screen.page === 'machine'
					? machinePage(h, screen, directory)
					: {
							content: () => (screen.exposuresPage ? exposuresList(h, screen) : home(h, screen)),
							read: screen.inventoryRead,
							title: screen.title
						}
			return h.div.class('deploy-workspace').children(
				h.nav
					.class('deploy-sidebar')
					.attr('aria-label', 'Deploy')
					.children(
						h.div.children(LogoTile(h, {pixel: true, source: appMarks.deploy}), 'Deploy'),
						Array.map(pages, entry =>
							screen
								.showPage(RowLink(h, Option.some(entry.href)), ROW_OPEN, entry.id)
								.key(entry.id)
								.class('split-nav')
								.attrs({'aria-current': entry.current ? 'page' : undefined})
								.children(Icon(h, PAGES[entry.id].symbol, 16), entry.label)
						)
					),
				splitPane(h, {
					app: 'deploy',
					back: Option.map(screen.selection.id, () => ({
						href: DeployRoute.print(screen.parent),
						label: Option.match(service, {onNone: () => screen.title, onSome: item => item.title}),
						press: screen.selection.back,
						symbol: Option.isSome(service) ? 'server.rack' : PAGES[screen.page].symbol
					})),
					beside: screen.exposuresPage && !screen.emptyExposures && PaneRead.is('Ready')(screen.inventoryRead),
					detail: detail(h, screen, directory),
					detailKey: screen.selection.id,
					list: {...page, controls: headerActions(h, accountToolbar(screen)), lead: false},
					notice: screen.notice,
					pages,
					retry: screen.retry
				}),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
