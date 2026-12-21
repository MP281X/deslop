import {Array, Function, Option, Predicate} from 'effect'

import {countFormat, listTitle} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {NO_LINE, sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {PickMenu, SegmentButton, Segmented} from '@deslop/components/web/controls'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {Screen, Shell, navSections} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'

import {scopeApp, type ScopeScreen} from '#app'
import {ScopeRoute, sectionSearch} from '#reads'

import {SECTIONS} from '#activity/shared.ts'
import {detail, detailOpen, parent} from '#detail/web.ts'
import {logRows, metricList, overviewRows} from '#list/web.ts'
import {SourceBrowser} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {reloadSearch, SaveSearch, searchInput} from '#search/web.ts'

const ui = webComponents<never>()

// Each section offers the same time range next to its app filter.
function list(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const range = Segmented(h, 'Time range').children(
		Array.map(Range.literals, id =>
			screen.pickRange(
				SegmentButton(h, {current: id === screen.range, label: id})
					.key(id)
					.attr('data-wide', id === '30d' && screen.range !== id ? '' : undefined),
				'click',
				() => Option.some(id)
			)
		)
	)
	if (Predicate.isNotUndefined(screen.pick)) {
		return {
			content: () => (screen.section === 'logs' ? logRows(h, screen, filter) : metricList(h, screen, filter)),
			controls: range,
			filters: PickMenu(h, screen.pick),
			read: READY,
			title: ''
		} satisfies PaneOptions<never>
	}
	return {
		content: () => overviewRows(h, screen, filter),
		controls: screen.overviewAnswered ? range : undefined,
		lead: Mark(h, {symbol: sectionOf(SECTIONS, screen.section).symbol}),
		read: screen.overviewRead,
		title: listTitle(screen.title, filter.value)
	} satisfies PaneOptions<never>
}

// Scope on the web: its sections in the bar, the section's rows in the list, and a route's runs, a run or a metric in the detail; beside an Overview with something to look at, the first one before a tap.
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
									// Beside an Overview with something to look at, the first one stands in the detail before a tap; while the Overview loads the split stands already, so it never snaps narrower.
									beside:
										screen.defaultReady ||
										(screen.section === 'overview' &&
											screen.depth === 0 &&
											PaneRead.is('Loading')(screen.overviewRead)),
									detail: detail(h, screen),
									// What the detail holds, so a fold keeps its place and another one starts at the top.
									detailKey: Option.map(screen.selection.id, id =>
										Option.match(screen.route.search.trace, {onNone: () => id, onSome: trace => `${id}:${trace}`})
									),
									list: list(h, screen, filter),
									listKey: screen.section,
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
												? {figure: Option.some(countFormat.format(screen.look.length)), summary: Option.none()}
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
