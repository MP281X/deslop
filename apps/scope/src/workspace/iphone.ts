import {Native} from '@effect/ui-native'

import {Array, Function, Option} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/pane'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'

import {detail} from '#detail/iphone.ts'
import {home} from '#list/iphone.ts'
import {SourceBrowser} from '#search/screen.ts'

// The list's toolbar: the apps to read, in the system's menu with the chosen one checked, beside the account's.
function toolbarOf(screen: ScopeScreen) {
	if (!Array.isReadonlyArrayNonEmpty(screen.apps)) return screen.toolbar
	return {
		...screen.toolbar,
		actions: [
			{
				id: 'apps',
				label: 'Apps',
				menu: [
					{checked: Option.isNone(screen.directorySource), id: 'all-apps', label: 'All apps'},
					...Array.map(screen.apps, app => ({checked: app.active, id: app.id, label: app.name}))
				],
				symbol: 'line.3.horizontal.decrease'
			},
			...screen.toolbar.actions
		]
	} satisfies ToolbarOptions
}

// Scope's one screen: the operations and the runs over the range beside the one chosen.
export const ScopeIPhoneApp = scopeApp()(Native.vocabulary, (h, screen) =>
	SourceBrowser(h, {
		key: 'source',
		props: {app: screen.directorySource, range: screen.range},
		view: filter =>
			NativeTheme(h, scheme => {
				const ui = nativeComponents<never>({hue: hues.scope, scheme, system})
				return Option.match(shellProblem(h, ui, screen, Option.none()), {
					onNone: () =>
						h.view
							.style(NATIVE_STYLES[scheme].frame)
							.children(
								splitPane<never>(h, system, {
									detail: detail(h, screen, scheme),
									list: {
										content: () => home(h, screen, scheme, filter),
										read: screen.listRead,
										title: 'Scope',
										toolbar: toolbarOf(screen)
									},
									retry: screen.retry
								}),
								...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)),
								updateBar(h, system)
							),
					onSome: Function.identity
				})
			})
	})
)
