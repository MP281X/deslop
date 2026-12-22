import {Function, Option} from 'effect'

import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {Range} from '@deslop/components/range'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import {scopeApp} from '#app'

import {appList, pageList, sidebarItems} from '#page/iphone.ts'
import {placeId} from '#page/screen.ts'

// Scope on the iPhone: one page for the app that needs a look, the others a slide along the sidebar away, and beside it on the open Duo the list of them all.
export function ScopeIPhoneApp(elements: PhoneVocabulary) {
	return scopeApp(elements, {detailed: false}, (h, screen) =>
		NativeTheme(h, theme =>
			Option.match(shellProblem(h, nativeComponents<never>(theme.scheme), screen), {
				onNone: () =>
					h.view
						.style(frame(theme))
						.children(
							sidebarPage<never>(h, system, {
								accent: APP_TINTS.scope[theme.scheme],
								account: screen.accountSignOut,
								beside: () => appList(screen, theme),
								breadth: 340,
								controls: screen.controls,
								items: sidebarItems(screen),
								main: layout => pageList(screen, theme, layout),
								open: screen.openRow,
								over: accountAlert<never>(system, screen.accountSignOut),
								range: {choose: screen.pickRange, ranges: Range.literals, selected: screen.range},
								selected: placeId(screen.page.place),
								theme
							})
						),
				onSome: Function.identity
			})
		)
	)
}
