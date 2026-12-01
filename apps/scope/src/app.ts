import type {Component, View} from '@effect/ui'

import {Array, Boolean, Option, Predicate, Schema} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'

import {ScopeRoute} from '#reads'

import {Message, scopeNavigation} from '#operations/screen.ts'
import {screenFor} from '#workspace/screen.ts'

export type ScopeScreen = Omit<AppScreen<Component.Headless.Parts<ReturnType<typeof screenFor>>>, 'toolbar'> & {
	readonly toolbar: ToolbarOptions
}

export function scopeApp(iphone: boolean) {
	const navigation = scopeNavigation(iphone)
	const app = shellApp({
		every: '30 seconds',
		missing: 'Page not found',
		name: 'Scope',
		props: Schema.Struct({route: ScopeRoute}),
		screen: screenFor(iphone, navigation),
		workspace: navigation.layer
	})
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: ScopeScreen) => View.Content<never, R>
	) {
		return app(elements, (h, screen) => {
			const toolbar = screen.toolbar
			if (screen.signOutAccount === undefined) return view(h, screen)
			const signOut = screen.accountSignOut
			return view(h, {
				...screen,
				toolbar: {
					actions: [
						{
							id: 'options',
							label: 'Scope controls',
							menu: [
								...Boolean.match(Predicate.isString(screen.signOutAccount), {
									onFalse: Array.empty,
									onTrue: () => [{disabled: true, id: 'account', label: `@${screen.signOutAccount}`}]
								}),
								{
									disabled: signOut.pending,
									id: 'sign-out',
									label: 'Sign out',
									symbol: 'rectangle.portrait.and.arrow.right'
								}
							],
							symbol: 'ellipsis'
						},
						...toolbar.actions
					],
					choose: (el, event, idOf) =>
						signOut.press(
							toolbar.choose(el, event, payload =>
								Option.getOrUndefined(Option.liftPredicate(idOf(payload), id => id !== 'sign-out'))
							),
							event,
							payload => idOf(payload) === 'sign-out'
						)
				} satisfies ToolbarOptions
			})
		})
	}
}

// The page measures the waterfall's width, which sizes its bars.
export function resized(width: number) {
	return Message.Resize({width})
}
