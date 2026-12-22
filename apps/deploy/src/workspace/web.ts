import {Array, Function, Option, Struct} from 'effect'

import {LOADING, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {SegmentButton, Segmented} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'

import type {DeployScreen} from '#app'
import {DeployRoute, RANGE} from '#reads'

import {appPage} from '#app-detail/web.ts'
import {itemList} from '#home/web.ts'
import {machinePage} from '#machine/web.ts'

// The machine and its apps under one bar, the one on show beside them. Until the launch knows what needs the person, both columns wait, so neither changes under the pointer.
export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () => {
		const read = Option.isNone(screen.overview) && screen.inventoryRead === READY ? LOADING : screen.inventoryRead
		return Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'deploy',
				back: Option.map(screen.picked, () => ({
					href: DeployRoute.print(
						DeployRoute.Home({search: {range: Option.liftPredicate(screen.range, range => range !== RANGE)}})
					),
					label: 'Deploy',
					press: screen.selection.back
				})),
				bar: true,
				beside: true,
				detail: Option.match(screen.overview, {
					onNone: () => ({content: Function.constUndefined, read, title: ''}) satisfies PaneOptions<never>,
					onSome: overview =>
						({
							content: () =>
								Option.match(overview.app, {onNone: () => machinePage(h, overview), onSome: page => appPage(h, page)}),
							read,
							title: Option.match(overview.app, {onNone: () => overview.title, onSome: page => page.entry.title})
						}) satisfies PaneOptions<never>
				}),
				detailKey: Option.map(screen.overview, Struct.get('id')),
				list: {
					bones: {mark: true},
					content: () => Option.getOrUndefined(Option.map(screen.overview, overview => itemList(h, screen, overview))),
					// The span every chart reads: 10m, 1h, 24h, 7d and 30d.
					controls: Segmented(h, 'Range').children(
						Array.map(Range.literals, range =>
							screen.pickSpan(SegmentButton(h, {current: screen.range === range, label: range}), 'click', range)
						)
					),
					read,
					title: 'Deploy'
				},
				name: 'Deploy',
				notice: screen.notice,
				retry: screen.retry,
				sections: []
			}),
			...Option.toArray(accountNotice(h, screen.accountSignOut))
		)
	})
}
