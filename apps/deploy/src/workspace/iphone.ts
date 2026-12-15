import {Function, Option} from 'effect'

import {Control, accountMenu, signOutChoice} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {detail} from '#app-detail/iphone.ts'
import {exposuresList} from '#exposures/iphone.ts'
import {home} from '#home/iphone.ts'
import {directoryOf} from '#machine/iphone.ts'

// Deploy's one screen: the machine's CPU over the range and every service beside the one chosen.
export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, screen), {
			onNone: () => {
				const directory = directoryOf(screen, theme)
				return h.view.style(frame(theme.scheme)).children(
					splitPane<never>(h, system, {
						detail: detail(h, screen, directory),
						list: {
							content: layout => {
								if (screen.emptyExposures) {
									return unavailable<never>(system, {symbol: 'globe', title: 'No exposed services'})
								}
								return screen.exposuresPage ? exposuresList(screen, theme) : home(screen, directory, layout)
							},
							...(!screen.exposuresPage && {
								range: {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range}
							}),
							notice: screen.notice,
							read: screen.inventoryRead,
							title: screen.title,
							// Who is signed in and the way out, which the list's profile picture takes over.
							toolbar: {
								actions: [
									Control.cases.Command.make({
										id: screen.exposuresPage ? 'resources' : 'exposures',
										label: screen.exposuresPage ? 'Resources' : 'Exposures',
										nativeSymbol: Option.some(screen.exposuresPage ? 'square.grid.2x2' : 'globe'),
										primary: true
									}),
									...accountMenu({
										account: screen.signOutAccount,
										app: 'Deploy',
										pending: screen.accountSignOut.pending
									})
								],
								choose: signOutChoice(screen.choose, screen.accountSignOut.pressWhen)
							}
						},
						presentation: accountAlert<never>(system, screen.accountSignOut),
						retry: screen.retry,
						single: screen.emptyExposures || !PaneRead.is('Ready')(screen.inventoryRead)
					})
				)
			},
			onSome: Function.identity
		})
	})
}
