import {Array, Function, Option, pipe} from 'effect'

import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Search, SearchInput, Toolbar} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell, type NavPage} from '@deslop/components/web/shell'

import type {DeployScreen} from '#app'
import {DeployRoute, Page, isDetail} from '#reads'

import {HOME, PAGES, pageSearch} from './screen.ts'

import {detail} from '#app-detail/web.ts'
import {exposuresList} from '#exposures/web.ts'
import {appsTable, emptyLine} from '#home/view.ts'
import type {AppsTableOptions} from '#home/view.ts'
import {accountToolbar, directoryOf, machinePage} from '#machine/web.ts'

// A page's own address, which a plain click opens in place.
function pageLink(page: Page) {
	return DeployRoute.print(DeployRoute.Home({search: {page: pageSearch(page)}}))
}

// An apps page, or with nothing to list its empty state in the list's place.
export function appsPage(h: WebHost, screen: AppsTableOptions) {
	if (Array.isReadonlyArrayEmpty(screen.list) && Array.isReadonlyArrayEmpty(screen.previews)) {
		return [Empty(h, {symbol: PAGES[screen.page].symbol, title: screen.emptyLabel})]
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
			// The machine is the home the mark opens, so the sidebar lists only the pages under it.
			const pages = pipe(
				Page.literals,
				Array.filter(id => id !== HOME),
				Array.map(
					id =>
						({
							count: Option.none(),
							current: screen.page === id,
							href: pageLink(id),
							label: PAGES[id].label,
							mark: Option.none(),
							press: Option.some((el, event) => screen.showPage(el, event, id)),
							section: Option.none(),
							share: Option.none(),
							symbol: Option.some(PAGES[id].symbol)
						}) satisfies NavPage
				)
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
					list: {
						...page,
						controls: Toolbar(h, accountToolbar(screen)),
						// The same search the iPhone's bar sends: the page's rows, and on the home every app and job.
						search: Search(
							h,
							screen
								.search(SearchInput(h, {label: screen.searchPrompt}), 'input')
								.attr('name', 'search')
								.value(screen.query)
						)
					},
					name: 'Deploy',
					notice: screen.notice,
					retry: screen.retry,
					sidebar: {
						home: {
							current: screen.page === HOME,
							href: pageLink(HOME),
							press: (el, event) => screen.showPage(el, event, HOME)
						},
						pages
					}
				}),
				...Option.toArray(accountNotice(h, screen.accountSignOut))
			)
		},
		onSome: Function.identity
	})
}
