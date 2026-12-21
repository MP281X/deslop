import {Function, Option} from 'effect'

import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {CANVAS} from './screen.ts'

import {machinePage, spanViews} from '#machine/iphone.ts'

export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, screen), {
			onNone: () =>
				h.view
					.style(frame(theme))
					.children(
						splitPane<never>(h, system, {
							accent: APP_TINTS.deploy[theme.scheme],
							account: screen.accountSignOut,
							detail: {content: Function.constUndefined, read: screen.inventoryRead, title: ''},
							list: {
								...machinePage(screen, theme),
								notice: screen.notice,
								place: screen.page,
								views: spanViews(screen)
							},
							presentation: accountAlert<never>(system, screen.accountSignOut),
							retry: screen.retry,
							sections: sectionsOf(CANVAS, {choose: screen.choose, selected: screen.page}),
							single: true
						})
					),
			onSome: Function.identity
		})
	})
}
