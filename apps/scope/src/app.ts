import {Option, Schema} from 'effect'

import type {Component, View} from 'effect/ui'

import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'

import {ScopeRoute} from '#reads'

import {scopeNavigation} from '#operations/screen.ts'
import {TraceDisclosures, type Disclosures} from '#traces/screen.ts'
import {screenFor} from '#workspace/screen.ts'

export type ScopeScreen = Omit<AppScreen<Component.Headless.Parts<ReturnType<typeof screenFor>>>, 'toolbar'> & {
	readonly disclosures: Disclosures
	readonly toolbar: ToolbarOptions
}

export function scopeApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: ScopeScreen) => View.Content<never, R>
) {
	const navigation = scopeNavigation()
	return shellApp({
		every: '30 seconds',
		name: 'Scope',
		props: Schema.Struct({route: ScopeRoute}),
		screen: screenFor(navigation),
		workspace: navigation.layer
	})(elements, (h, screen) =>
		TraceDisclosures(h, {
			key: 'disclosures',
			props: {
				// A trace opens with the span where it broke already expanded, on the web and the iPhone.
				failure: screen.detail.state === 'ready' ? screen.detail.failure : Option.none(),
				id: screen.detail.state === 'ready' ? Option.some(screen.detail.traceId) : Option.none(),
				pinned: screen.route.search.span
			},
			view: disclosures =>
				view(h, {
					disclosures,
					...screen,
					toolbar: {
						actions: [
							...screen.toolbar.actions,
							...accountMenu({account: screen.signOutAccount, app: 'Scope', pending: screen.accountSignOut.pending})
						],
						choose: signOutChoice(screen.toolbar.choose, screen.accountSignOut.pressWhen)
					}
				})
		})
	)
}
