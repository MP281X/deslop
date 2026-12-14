import {Array, Function, Option} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebVocabulary} from '@deslop/components/web/page'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {scopeApp} from '#app'
import {ScopeRoute} from '#reads'

import {detail} from '#detail/web.ts'
import {toolbarOf} from '#directory/screen.ts'
import {home, operationsLine} from '#list/web.ts'
import {metricDetail} from '#metrics/web.ts'
import {parentSearch} from '#operations/screen.ts'
import {SourceBrowser} from '#search/screen.ts'
import {reloadSearch, SaveSearch, searchButton, searchField, viewPages} from '#search/web.ts'

const ui = webComponents<never>()

// Scope's one screen: the operations and the runs over the range beside the one chosen.
export function ScopeWebApp(elements: WebVocabulary) {
	const previous = reloadSearch()
	return scopeApp()(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {
				app: screen.directorySource,
				draft: Option.filter(
					previous,
					saved => screen.accountGeneration === 0 && Option.contains(screen.searchOwner, saved.owner)
				),
				range: screen.range,
				route: screen.route
			},
			view: filter =>
				Option.match(shellProblem(h, ui, screen), {
					onNone: () =>
						h.div.onMount(SaveSearch({owner: screen.searchOwner, value: filter.value})).children(
							splitPane(h, {
								app: 'scope',
								back: Option.liftPredicate(
									{
										// The list's address: the operations, metrics or logs it was opened from.
										href: ScopeRoute.print(
											ScopeRoute.Home({search: parentSearch(screen.route.search, {dismissed: true})})
										),
										press: screen.selection.back
									},
									() => screen.depth > 0
								),
								detail: Option.match(screen.metric, {
									onNone: () => detail(h, screen),
									onSome: metric => metricDetail(h, metric, screen.range, screen.retry)
								}),
								detailKey: screen.selection.id,
								list: {
									content: () => [filter.searching && searchField(h, filter), home(h, screen, filter)],
									controls: [
										rangeControl(h, {
											// The range is the toolbar's choice named `range:`.
											choose: ((el, event, idOf) =>
												screen.toolbar.choose(el, event, payload =>
													Option.map(idOf(payload), id => `range:${id}`)
												)) satisfies ToolbarOptions['choose'],
											ranges: TimeFrame.literals,
											selected: screen.range
										}),
										!filter.searching && searchButton(h, filter),
										headerActions(h, toolbarOf(screen))
									],
									// The log search draws its own state under the field, which stays while it reads.
									read: {logs: READY, metrics: screen.metricsRead, operations: screen.listRead}[filter.mode],
									subtitle:
										filter.mode === 'operations' && Array.isReadonlyArrayNonEmpty(screen.operations)
											? operationsLine(screen.operations)
											: undefined,
									title: 'Scope',
									// An opened field stays while a mode's first read lands; only its rows wait.
									waiting: () => [filter.searching && searchField(h, filter), home(h, screen, filter)]
								},
								pages: viewPages(screen.route, filter),
								retry: screen.retry
							}),
							...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
						),
					onSome: Function.identity
				})
		})
	)
}
