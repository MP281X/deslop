import {Function, Option} from 'effect'

import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebVocabulary} from '@deslop/components/web/page'
import {headerActions, splitPane} from '@deslop/components/web/split'

import {scopeApp} from '#app'
import {ScopeRoute} from '#reads'

import {detail} from '#detail/web.ts'
import {home} from '#list/web.ts'
import {metricDetail} from '#metrics/web.ts'
import {parentSearch} from '#operations/screen.ts'
import {SourceBrowser} from '#search/screen.ts'
import {closeButton, reloadSearch, SaveSearch, searchField, viewPages} from '#search/web.ts'

const ui = webComponents<never>()

// Scope's one screen: every app's hour and the last ten days' incidents, beside what was chosen.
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
				route: screen.route,
				web: true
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
								beside: screen.detail.state !== 'empty' || Option.isSome(screen.metric),
								detail: Option.match(screen.metric, {
									onNone: () => detail(h, screen),
									onSome: metric => metricDetail(h, metric, screen.range, screen.retry)
								}),
								detailKey: screen.selection.id,
								list: {
									content: () => home(h, screen, filter),
									// No permanent search: `/` opens the logs' own, which a close returns from.
									controls: [filter.searching && closeButton(h, filter), headerActions(h, screen.toolbar)],
									// The log search draws its own state under the field, which stays while it reads.
									read: {logs: READY, metrics: screen.metricsRead, operations: screen.listRead}[filter.mode],
									// The field stays in the header while a mode's first read lands; only its rows wait.
									search: filter.searching && searchField(h, filter),
									title: 'Scope',
									waiting: () => home(h, screen, filter)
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
