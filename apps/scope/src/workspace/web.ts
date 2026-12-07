import {Array, Function, Option} from 'effect'

import {Html} from 'effect/ui/html'

import type {ToolbarOptions} from '@deslop/components/model'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'
import {ScopeRoute} from '#reads'

import {detail} from '#detail/web.ts'
import {home, searchField} from '#list/web.ts'
import {SourceBrowser} from '#search/screen.ts'

// The list's address: the operations of the chosen app, none opened.
function listHref(screen: ScopeScreen) {
	return ScopeRoute.print(
		ScopeRoute.Home({
			search: {
				all: Option.isNone(screen.directorySource) ? Option.some('1' as const) : Option.none(),
				operation: Option.none(),
				pane: Option.some('Operations' as const),
				range: Option.some(screen.range),
				side: Option.none(),
				source: screen.directorySource,
				span: Option.none(),
				trace: Option.none()
			}
		})
	)
}

// The list's controls: the apps to read, in a menu with the chosen one checked, beside the account's.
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

const ui = webComponents<never>({hue: hues.scope})

// Scope's one screen: the operations and the runs over the range beside the one chosen.
export const ScopeWebApp = scopeApp()(Html.vocabulary, (h, screen) =>
	SourceBrowser(h, {
		key: 'source',
		props: {app: screen.directorySource, range: screen.range},
		view: filter =>
			Option.match(shellProblem(h, ui, screen, Option.none()), {
				onNone: () =>
					h.div.children(
						splitPane(h, {
							back: Option.liftPredicate(
								{href: listHref(screen), press: screen.selection.back},
								() => screen.depth > 0
							),
							detail: detail(h, screen),
							list: {
								content: () => [searchField(h, filter), home(h, screen, filter)],
								controls: [
									rangeControl(h, {
										// The range is the toolbar's choice named `range:`.
										choose: ((el, event, idOf) =>
											screen.toolbar.choose(el, event, payload =>
												Option.map(idOf(payload), id => `range:${id}`)
											)) satisfies ToolbarOptions['choose'],
										ranges: TimeFrame.literals,
										selected: screen.range
									}),
									headerActions(h, toolbarOf(screen))
								],
								read: screen.listRead,
								title: 'Scope'
							},
							retry: screen.retry
						}),
						...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem))
					),
				onSome: Function.identity
			})
	})
)
