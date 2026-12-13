import {Function, Option} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {webComponents} from '@deslop/components/web/components'
import type {WebVocabulary} from '@deslop/components/web/page'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'
import {ScopeRoute} from '#reads'

import {detail} from '#detail/web.ts'
import {toolbarOf} from '#directory/screen.ts'
import {home} from '#list/web.ts'
import {metricDetail} from '#metrics/web.ts'
import {SourceBrowser} from '#search/screen.ts'
import {reloadSearch, SaveSearch, searchButton, searchField, viewMenu} from '#search/web.ts'

// The list's address: the operations of the chosen app, none opened.
function listHref(screen: ScopeScreen) {
	return ScopeRoute.print(
		ScopeRoute.Home({
			search: {
				all: Option.isNone(screen.directorySource) ? Option.some('1' as const) : Option.none(),
				metric: Option.none(),
				operation: Option.none(),
				pane: Option.some('Operations' as const),
				range: Option.some(screen.range),
				side: Option.none(),
				source: screen.directorySource,
				span: Option.none(),
				trace: Option.none()
			}
		})
	)
}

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
				metric: Option.isSome(screen.metric),
				range: screen.range
			},
			view: filter =>
				Option.match(shellProblem(h, ui, screen), {
					onNone: () =>
						h.div.onMount(SaveSearch({mode: filter.mode, owner: screen.searchOwner, value: filter.value})).children(
							splitPane(h, {
								back: Option.liftPredicate(
									{href: listHref(screen), press: screen.selection.back},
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
										viewMenu(h, filter),
										headerActions(h, toolbarOf(screen))
									],
									// The log search draws its own state under the field, which stays while it reads.
									read: {logs: READY, metrics: screen.metricsRead, operations: screen.listRead}[filter.mode],
									title: 'Scope',
									// An opened field stays while a mode's first read lands; only its rows wait.
									waiting: () => [filter.searching && searchField(h, filter), home(h, screen, filter)]
								},
								retry: screen.retry
							}),
							...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem))
						),
					onSome: Function.identity
				})
		})
	)
}
