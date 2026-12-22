import {Option, Schema, Struct} from 'effect'

import type {Component, View} from 'effect/ui'

import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'

import {ScopeRoute} from '#reads'

import {scopeNavigation} from '#operations/screen.ts'
import {TraceDisclosures, type Disclosures} from '#traces/screen.ts'
import {screenFor} from '#workspace/screen.ts'

export type ScopeScreen = AppScreen<Component.Headless.Parts<ReturnType<typeof screenFor>>> & {
	readonly disclosures: Disclosures
}

export function scopeApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	// Whether the routes are drawn with their small charts and a step opens what it holds, which are then read.
	options: {readonly detailed: boolean},
	view: (h: View.WithTags<never, unknown, V>, screen: ScopeScreen) => View.Content<never, R>
) {
	const navigation = scopeNavigation()
	return shellApp({
		every: '30 seconds',
		name: 'Scope',
		props: Schema.Struct({route: ScopeRoute}),
		screen: screenFor(navigation, options),
		workspace: navigation.layer
	})(elements, (h, screen) =>
		TraceDisclosures(h, {
			key: 'disclosures',
			props: {
				id: Option.map(screen.page.run, Struct.get('id')),
				// A link to a step opens it.
				pinned: Option.filter(screen.route.search.span, () => options.detailed)
			},
			view: disclosures => view(h, {disclosures, ...screen})
		})
	)
}
