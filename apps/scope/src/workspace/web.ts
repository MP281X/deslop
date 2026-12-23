import {Array, Function, Option} from 'effect'

import {Range} from '@deslop/components/range'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {SegmentButton, Segmented} from '@deslop/components/web/controls'
import type {WebVocabulary} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'

import {scopeApp} from '#app'
import {ScopeRoute, canvasSearch, levelOf, routeKeyOf} from '#reads'

import {appsPane, pagePane} from '#page/web.ts'
import {OperationKey} from '#telemetry/contract.ts'

const ui = webComponents<never>()

// Scope on the web: every app, and beside them the page of the one that needs a look or was chosen.
export function ScopeWebApp(elements: WebVocabulary) {
	return scopeApp(elements, {detailed: true}, (h, screen) =>
		Option.match(shellProblem(h, ui, screen), {
			onNone: () =>
				Screen(h).children(
					Shell(h, {
						account: {...screen.accountSignOut, signIn: screen.authenticate},
						app: 'scope',
						back: Option.liftPredicate(
							{
								// Folded, a route's page is its app's with another row marked, so one press leaves both.
								follows: levelOf(screen.route.search) > 1,
								href: ScopeRoute.print(ScopeRoute.Home({search: canvasSearch(screen.route.search.range)})),
								label: 'Apps',
								press: screen.selection.back
							},
							() => screen.opened
						),
						beside: true,
						detail: pagePane(h, screen),
						// A route chosen far down the list is a page of its own, which starts at its top.
						detailKey: Option.some(
							Array.join(
								[screen.page.place, ...Option.toArray(Option.map(routeKeyOf(screen.route.search), OperationKey.id))],
								':'
							)
						),
						jumps: screen.jumps(),
						list: {
							content: () => appsPane(h, screen),
							controls: Segmented(h, 'Time range').children(
								Array.map(Range.literals, id =>
									screen.pickRange(SegmentButton(h, {current: id === screen.range, label: id}).key(id), 'click', () =>
										Option.some(id)
									)
								)
							),
							read: screen.page.read,
							title: 'Apps'
						},
						name: 'Scope',
						notice: screen.page.notice ?? screen.disclosures.notice,
						retry: screen.retry
					}),
					...Option.toArray(accountNotice(h, screen.accountSignOut))
				),
			onSome: Function.identity
		})
	)
}
