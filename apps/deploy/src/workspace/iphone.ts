import {Array, Function, Option, Predicate, pipe} from 'effect'

import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {rowList} from '@deslop/components/native/rows'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {paneProblem} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {appPage} from '#app-detail/iphone.ts'
import {appSections, markOf, spokenOf} from '#home/iphone.ts'
import {MACHINE} from '#inventory/contract.ts'
import {machinePage} from '#machine/iphone.ts'

function canvas(h: PhoneHost, screen: DeployScreen, theme: Theme) {
	const overview = Option.getOrUndefined(screen.overview)
	const shared = {
		accent: APP_TINTS.deploy[theme.scheme],
		account: screen.accountSignOut,
		open: screen.chosen,
		over: accountAlert<never>(system, screen.accountSignOut),
		range: {choose: screen.pickRange, ranges: Range.literals, selected: screen.range},
		theme
	}
	if (Predicate.isUndefined(overview)) {
		return sidebarPage<never>(h, system, {
			...shared,
			items: [],
			main: () =>
				Option.match(paneProblem(screen.inventoryRead), {
					onNone: () => loadingView<never>(system, {grouped: true}),
					onSome: problem =>
						unavailable<never>(system, {
							cause: problem.cause,
							retry: problem.retry ? screen.retry : undefined,
							symbol: STATE_SYMBOLS.failed,
							title: problem.title
						})
				})
		})
	}
	return sidebarPage<never>(h, system, {
		...shared,
		// With no app read, the machine has the whole width.
		beside: Array.isReadonlyArrayNonEmpty(overview.apps)
			? () =>
					rowList<never>({
						accent: shared.accent,
						choose: screen.rowAct,
						key: 'apps',
						open: screen.chosen,
						refresh: screen.retry,
						sections: appSections(overview),
						selected: overview.id,
						theme
					})
			: undefined,
		breadth: 358,
		// The machine first, then what needs the person and every service. A calm job or address is reached from the list, and stands here only while it is on show.
		items: [
			{id: MACHINE, mark: {kind: 'symbol', symbol: 'server.rack'}, title: overview.title},
			...pipe(
				overview.apps,
				Array.filter(entry => entry.needs || entry.group === 'services' || entry.id === overview.id),
				Array.map(entry => ({
					id: entry.id,
					label: spokenOf(entry),
					mark: markOf(entry),
					title: entry.title,
					tone: entry.needs ? entry.tone : undefined
				}))
			)
		],
		main: () =>
			Option.match(overview.app, {
				onNone: () => machinePage(screen, theme, overview),
				onSome: page => appPage(screen, theme, page)
			}),
		selected: overview.id
	})
}

export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, theme =>
		Option.match(shellProblem(h, nativeComponents<never>(theme.scheme), screen), {
			onNone: () => h.view.style(frame(theme)).children(canvas(h, screen, theme)),
			onSome: Function.identity
		})
	)
}
