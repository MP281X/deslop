import {Array, Predicate, Schema} from 'effect'

import type {Component, View} from 'effect/ui'

import {signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'

import {ScopeRoute} from '#reads'

import {scopeNavigation} from '#operations/screen.ts'
import {screenFor} from '#workspace/screen.ts'

export type ScopeScreen = Omit<AppScreen<Component.Headless.Parts<ReturnType<typeof screenFor>>>, 'toolbar'> & {
	readonly toolbar: ToolbarOptions
}

export function scopeApp(options: {readonly iphone: boolean}) {
	const navigation = scopeNavigation(options)
	const app = shellApp({
		every: '30 seconds',
		missing: 'Page not found',
		name: 'Scope',
		props: Schema.Struct({route: ScopeRoute}),
		screen: screenFor(options, navigation),
		workspace: navigation.layer
	})
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: ScopeScreen) => View.Content<never, R>
	) {
		return app(elements, (h, screen) => {
			if (screen.signOutAccount === undefined) return view(h, screen)
			return view(h, {
				...screen,
				toolbar: {
					actions: [
						{
							id: 'options',
							label: 'Scope controls',
							menu: [
								...(Predicate.isString(screen.signOutAccount)
									? [{disabled: true, id: 'account', label: `@${screen.signOutAccount}`}]
									: Array.empty()),
								{
									disabled: screen.accountSignOut.pending,
									id: 'sign-out',
									label: 'Sign out',
									symbol: 'rectangle.portrait.and.arrow.right'
								}
							],
							symbol: 'ellipsis'
						},
						...screen.toolbar.actions
					],
					choose: signOutChoice(screen.toolbar.choose, screen.accountSignOut.pressWhen)
				} satisfies ToolbarOptions
			})
		})
	}
}
