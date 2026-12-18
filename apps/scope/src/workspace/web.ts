import {Array, Function, Option, Predicate} from 'effect'

import {countFormat, listTitle} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {NO_LINE, sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {PickMenu, RangeMenu} from '@deslop/components/web/controls'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {Screen, Shell, navSections} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'

import {scopeApp, type ScopeScreen} from '#app'
import {ScopeRoute, sectionSearch} from '#reads'

import {SECTIONS} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {detail, detailOpen, parent} from '#detail/web.ts'
import {logRows, metricList, overviewRows} from '#list/web.ts'
import {SourceBrowser} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {reloadSearch, SaveSearch, searchInput} from '#search/web.ts'

const ui = webComponents<never>()

// The section shown: its symbol, or the app it narrows to, its title, and how current it is with what it holds.
function list(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const lead = Option.match(screen.section === 'overview' ? Option.none() : screen.openApp, {
		onNone: () => Mark(h, {symbol: sectionOf(SECTIONS, screen.section).symbol}),
		onSome: app => appMark(h, app)
	})
	// The range menu stands in the same place on every section's header.
	const range = RangeMenu(h, {choose: screen.pickRange, ranges: Range.literals, selected: screen.range})
	// Logs and Metrics narrow to one app from the pick menu before the range.
	const controls = Predicate.isUndefined(screen.pick) ? range : [PickMenu(h, screen.pick), range]
	if (screen.section === 'logs') {
		return {
			content: () => logRows(h, screen, filter),
			controls,
			lead,
			// The search draws its own state in the rows, which stay while it reads.
			read: READY,
			subtitle: screen.sectionLine,
			title: listTitle(screen.title, filter.value)
		} satisfies PaneOptions<never>
	}
	if (screen.section === 'metrics') {
		return {
			content: () => metricList(h, screen, filter),
			controls,
			lead,
			read: READY,
			subtitle: screen.sectionLine,
			title: listTitle(screen.title, filter.value)
		} satisfies PaneOptions<never>
	}
	return {
		content: () => overviewRows(h, screen, filter),
		// While the page's first Overview loads, whether a route opens beside it is not known yet, so the header's controls wait for it rather than jump left as the list narrows; a reload over another range keeps them in place.
		controls: screen.overviewAnswered ? controls : undefined,
		lead,
		read: screen.overviewRead,
		subtitle: screen.headLine,
		title: listTitle(screen.title, filter.value)
	} satisfies PaneOptions<never>
}

// Scope on the web: its sections in the sidebar, the section's rows in the list, and a route's runs, a run or a metric in the detail; beside an Overview with something to look at, the first one before a tap.
export function ScopeWebApp(elements: WebVocabulary) {
	const previous = reloadSearch()
	return scopeApp(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {
				app: screen.section === 'logs' ? screen.openApp : Option.none(),
				draft: Option.filter(
					previous,
					saved => screen.accountGeneration === 0 && Option.contains(screen.searchOwner, saved.owner)
				),
				route: screen.route,
				web: true
			},
			view: filter =>
				Option.match(shellProblem(h, ui, screen), {
					onNone: () =>
						Screen(h)
							.onMount(SaveSearch({owner: screen.searchOwner, value: filter.value}))
							.children(
								Shell(h, {
									account: {...screen.accountSignOut, signIn: screen.authenticate},
									app: 'scope',
									back: detailOpen(screen) ? Option.some(parent(screen)) : Option.none(),
									// Beside an Overview with something to look at, the first one stands in the detail before a tap.
									beside: screen.defaultReady,
									detail: detail(h, screen),
									// What the detail holds, so a fold keeps its place and another one starts at the top.
									detailKey: Option.map(screen.selection.id, id =>
										Option.match(screen.route.search.trace, {onNone: () => id, onSome: trace => `${id}:${trace}`})
									),
									list: list(h, screen, filter),
									name: 'Scope',
									notice: screen.notice ?? screen.disclosures.notice ?? filter.notice,
									retry: screen.retry,
									search: searchInput(h, filter),
									sections: navSections(SECTIONS, {
										current: screen.section,
										href: id =>
											ScopeRoute.print(ScopeRoute.Home({search: sectionSearch(id, screen.route.search.range)})),
										// The Overview's figure is how many routes need a look.
										line: id =>
											id === 'overview' && Array.isReadonlyArrayNonEmpty(screen.look)
												? {
														figure: Option.some(countFormat.format(screen.look.length)),
														summary: Option.some(screen.verdict.title)
													}
												: NO_LINE,
										press: id => (el, event) => screen.showSection(el, event, id)
									})
								}),
								...Option.toArray(accountNotice(h, screen.accountSignOut))
							),
					onSome: Function.identity
				})
		})
	)
}
