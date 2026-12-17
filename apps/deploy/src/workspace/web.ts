import {Array, Function, Option} from 'effect'

import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Toolbar} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell, type NavPage} from '@deslop/components/web/shell'

import type {DeployScreen} from '#app'
import {DeployRoute, Page, isDetail} from '#reads'

import {PAGES, pageSearch} from './screen.ts'

import {detail} from '#app-detail/web.ts'
import {exposuresList} from '#exposures/web.ts'
import {appsTable, emptyLine} from '#home/view.ts'
import {accountToolbar, directoryOf, machinePage} from '#machine/web.ts'

// The machine's own pages sit under its label at the sidebar's foot.
const MACHINE_PAGES: readonly Page[] = ['machine', 'exposures']

// An apps page, or with nothing to list its empty state in the list's place.
function appsPage(h: WebHost, screen: DeployScreen) {
	if (Array.isReadonlyArrayEmpty(screen.list)) {
		return Empty(h, {symbol: PAGES[screen.page].symbol, title: screen.emptyLabel})
	}
	return [...emptyLine(h, screen), appsTable(h, screen)]
}

export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const directory = directoryOf(screen)
			const service = isDetail(screen.parent)
				? Array.findFirst(screen.list, item => Option.contains(screen.parent.search.app, item.id))
				: Option.none()
			const pages = Array.map(
				[...Array.filter(Page.literals, id => !Array.contains(MACHINE_PAGES, id)), ...MACHINE_PAGES],
				id =>
					({
						count: Option.none(),
						current: screen.page === id,
						href: DeployRoute.print(DeployRoute.Home({search: {page: pageSearch(id)}})),
						label: PAGES[id].label,
						mark: Option.none(),
						press: Option.some((el, event) => screen.showPage(el, event, id)),
						section: Option.liftPredicate('Machine', () => id === MACHINE_PAGES[0]),
						share: Option.none(),
						symbol: Option.some(PAGES[id].symbol)
					}) satisfies NavPage
			)
			const page =
				screen.page === 'machine'
					? machinePage(h, screen, directory)
					: {
							// The Exposures page says its own empty state; another page with nothing to list says so in the list's place.
							content: () => (screen.exposuresPage ? exposuresList(h, screen) : appsPage(h, screen)),
							read: screen.inventoryRead,
							title: screen.title
						}
			return Screen(h).children(
				Shell(h, {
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
					list: {...page, controls: Toolbar(h, accountToolbar(screen))},
					name: 'Deploy',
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
