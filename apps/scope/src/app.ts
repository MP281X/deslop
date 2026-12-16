import {Schema} from 'effect'

import type {Component, View} from 'effect/ui'

import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'

import {ScopeRoute} from '#reads'

import {scopeNavigation} from '#operations/screen.ts'
import {screenFor} from '#workspace/screen.ts'

export type ScopeScreen = Omit<AppScreen<Component.Headless.Parts<ReturnType<typeof screenFor>>>, 'toolbar'> & {
	readonly toolbar: ToolbarOptions
}

export function scopeApp(platform: {readonly web: boolean}) {
	const navigation = scopeNavigation()
	const app = shellApp({
		every: '30 seconds',
		name: 'Scope',
		props: Schema.Struct({route: ScopeRoute}),
		screen: screenFor(navigation, platform),
		workspace: navigation.layer
	})
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: ScopeScreen) => View.Content<never, R>
	) {
		return app(elements, (h, screen) =>
			view(h, {
				...screen,
				toolbar: {
					actions: [
						...screen.toolbar.actions,
						...accountMenu({account: screen.signOutAccount, app: 'Scope', pending: screen.accountSignOut.pending})
					],
					choose: signOutChoice(screen.toolbar.choose, screen.accountSignOut.pressWhen)
				}
			})
		)
	}
}
