import {Array, Option} from 'effect'

import {listTitle} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'

import type {DeployScreen} from '#app'
import {DeployRoute, RANGE, isDetail} from '#reads'

import {HOME, SECTIONS, pageSearch} from './screen.ts'

import {detail} from '#app-detail/web.ts'
import {exposuresList} from '#exposures/web.ts'
import {appsTable, emptyLine} from '#home/view.ts'
import type {AppsTableOptions} from '#home/view.ts'
import {directoryOf, machinePage, rangeSwitch} from '#machine/web.ts'

// An apps page, or with nothing to list its empty state in the list's place.
export function appsPage(h: WebHost, screen: AppsTableOptions) {
	if (Array.isReadonlyArrayEmpty(screen.list) && Array.isReadonlyArrayEmpty(screen.previews)) {
		return [Empty(h, {symbol: sectionOf(SECTIONS, screen.page).symbol, title: screen.emptyLabel})]
	}
	return [...emptyLine(h, screen), appsTable(h, screen)]
}

export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () => {
		const directory = directoryOf(screen)
		const service = isDetail(screen.parent)
			? Array.findFirst(screen.list, item => Option.contains(screen.parent.search.app, item.id))
			: Option.none()
		// The span the rows' usage reads, inline; Exposures read none.
		const listControls = screen.exposuresPage ? undefined : rangeSwitch(h, screen)
		const page =
			screen.page === 'machine'
				? machinePage(h, screen)
				: {
						// The Exposures page says its own empty state; another page with nothing to list says so in the list's place.
						content: () => (screen.exposuresPage ? exposuresList(h, screen) : appsPage(h, screen)),
						controls: listControls,
						read: screen.inventoryRead,
						title: listTitle(screen.title, screen.query)
					}
		return Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'deploy',
				back: Option.map(screen.selection.id, () => ({
					href: DeployRoute.print(screen.parent),
					label: Option.match(service, {onNone: () => screen.title, onSome: item => item.title}),
					press: screen.selection.back,
					symbol: Option.isSome(service) ? 'server.rack' : sectionOf(SECTIONS, screen.page).symbol
				})),
				// The home's first answer, the service in trouble or else the machine, and an exposure stand beside the list wherever it has room, from the first frame while the inventory loads.
				beside:
					(screen.page === HOME ||
						(screen.exposuresPage && (!screen.emptyExposures || PaneRead.is('Loading')(screen.inventoryRead)))) &&
					!PaneRead.is('Failed')(screen.inventoryRead),
				detail: detail(h, screen, directory),
				detailKey: screen.selection.id,
				list: page,
				name: 'Deploy',
				notice: screen.notice,
				retry: screen.retry,
				// The bar's search: the page's rows, and on the home every app and job.
				search: screen
					.search(SearchInput(h, {label: screen.searchPrompt, placeholder: SEARCH_OR_JUMP}), 'input')
					.attr('name', 'search')
					.value(screen.query),
				sections: navSections(SECTIONS, {
					current: screen.page,
					// A page's own address over the range chosen, which a plain click opens in place.
					href: id =>
						DeployRoute.print(
							DeployRoute.Home({
								search: {page: pageSearch(id), range: Option.liftPredicate(screen.range, range => range !== RANGE)}
							})
						),
					press: id => (el, event) => screen.showPage(el, event, id)
				})
			}),
			...Option.toArray(accountNotice(h, screen.accountSignOut))
		)
	})
}
