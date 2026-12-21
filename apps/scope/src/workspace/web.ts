import {Array, Function, Option} from 'effect'

import {Range} from '@deslop/components/range'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {PickMenu, SegmentButton, Segmented} from '@deslop/components/web/controls'
import type {WebVocabulary} from '@deslop/components/web/page'
import {Screen, Shell, navSections} from '@deslop/components/web/shell'

import {scopeApp} from '#app'
import {ScopeRoute, canvasSearch} from '#reads'

import {SECTIONS} from '#activity/shared.ts'
import {detail, detailOpen, parent} from '#detail/web.ts'
import {overviewRows} from '#list/web.ts'

const ui = webComponents<never>()

export function ScopeWebApp(elements: WebVocabulary) {
	return scopeApp(elements, (h, screen) =>
		Option.match(shellProblem(h, ui, screen), {
			onNone: () =>
				Screen(h).children(
					Shell(h, {
						account: {...screen.accountSignOut, signIn: screen.authenticate},
						app: 'scope',
						back: detailOpen(screen) ? Option.some(parent(screen)) : Option.none(),
						// Beside an Overview with something to look at, the first one stands in the detail before a tap; while the Overview loads the split stands already, so it never snaps narrower.
						beside: screen.defaultReady,
						detail: detail(h, screen),
						// What the detail holds, so a fold keeps its place and another one starts at the top.
						detailKey: Option.orElse(screen.route.search.trace, () =>
							screen.defaultShown && screen.detail.state === 'ready'
								? Option.some(screen.detail.traceId)
								: screen.selection.id
						),
						list: {
							content: () => overviewRows(h, screen),
							controls: Segmented(h, 'Time range').children(
								Array.map(Range.literals, id =>
									screen.pickRange(SegmentButton(h, {current: id === screen.range, label: id}).key(id), 'click', () =>
										Option.some(id)
									)
								)
							),
							filters: PickMenu(h, screen.pick),
							read: screen.overviewRead,
							title: '',
							waiting: () => overviewRows(h, screen)
						},
						listKey: screen.section,
						name: 'Scope',
						notice: screen.notice ?? screen.disclosures.notice,
						retry: screen.retry,
						sections: navSections(SECTIONS, {
							current: screen.section,
							href: () => ScopeRoute.print(ScopeRoute.Home({search: canvasSearch(screen.route.search.range)})),
							press: id => (el, event) => screen.showSection(el, event, id)
						})
					}),
					...Option.toArray(accountNotice(h, screen.accountSignOut))
				),
			onSome: Function.identity
		})
	)
}
