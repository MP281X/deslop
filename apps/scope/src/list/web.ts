import {Array, Option, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {Segmented} from '@deslop/components/web/controls'
import {ListDetail} from '@deslop/components/web/list-detail'
import {inZone} from '@deslop/runtime/shared/format'
import {TIME_FRAME_LABELS} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {MARKS} from '#activity/screen.ts'
import {ScopeHeader, ScopeHome, scopeFigures} from '#activity/web.ts'
import {fieldsView, waterfallView} from '#detail/web.ts'
import {appFilter, listRows} from '#directory/web.ts'
import type {BrowserParts} from '#search/screen.ts'

export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = Components<Html.H<never>, WebLeaf, View.Content<never>>

const ui: WebUi = webComponents<never>({hue: hues.scope})

// The web's list and detail side by side, or with no operation chosen and the list not asked for the home.
export function WebWorkspace(host: Html.H<never>, source: ScopeScreen, filter: BrowserParts) {
	const screen = {...source, detailToolbar: Array.filter(source.detailToolbar, action => action.id !== 'ranges')}
	const header = ScopeHeader(host, source, scopeFigures(source))
	return Option.getOrElse(
		shellProblem<Html.H<never>, WebLeaf, View.Content<never>>(host, ui, screen, Option.some(header)),
		() => {
			if (Option.isSome(screen.failure)) {
				return problemScreen<Html.H<never>, WebLeaf, View.Content<never>>(host, ui, {
					header,
					retry: screen.retry,
					text: 'Couldn’t load operations'
				})
			}
			if (Option.isNone(screen.selection.id) && !screen.listed) return ScopeHome(host, source)
			const query = String.toLowerCase(String.trim(filter.value))
			const operations = Array.filter(screen.operations, row =>
				String.includes(String.toLowerCase(row.item.title), query)
			)
			const quiet =
				!filter.logs &&
				!screen.loading &&
				screen.outOfDate === undefined &&
				screen.detail.state === 'empty' &&
				Array.isReadonlyArrayEmpty(screen.operations)
			const range = TIME_FRAME_LABELS[screen.range]
			const line = Option.match(screen.directorySource, {
				onNone: () => `No operations in the ${range}`,
				onSome: name => `No traces for ${name} in the ${range}`
			})
			const empty = ui.empty(host, {line: quiet || query === '' ? line : 'No matching operations', mark: MARKS.scope})
			return host.div.class('design-trace-workspace').children(
				ListDetail<never, never>(host, {
					defaultId: screen.defaultId,
					detail:
						quiet || (filter.logs && Option.isNone(screen.selection.id))
							? undefined
							: {
									content: [...waterfallView(host, screen, ui), ...(fieldsView(host, screen, ui) ?? [])],
									state: {state: 'ready'} as const
								},
					header: cells =>
						ScopeHeader(host, screen, scopeFigures(screen), {
							filters: [
								Segmented(
									host,
									'Scope mode',
									[
										{checked: !filter.logs, id: 'operations', label: 'Operations'},
										{checked: filter.logs, id: 'logs', label: 'Logs'}
									],
									(el, event, idOf) => filter.changeMode(el, event, Option.contains(idOf(undefined), 'logs'))
								),
								appFilter(host, screen)
							],
							...cells,
							// The trace's actions are cells of the header too.
							toolbar: {
								actions: [...(cells.toolbar ?? screen.toolbar).actions, ...screen.detailToolbar],
								choose: screen.toolbar.choose
							}
						}),
					list: {
						empty,
						// A failed refresh takes the place of the empty view.
						rows:
							Array.isReadonlyArrayEmpty(screen.operations) && screen.outOfDate !== undefined
								? undefined
								: listRows(host, ui, screen, {empty, filter, operations, query}),
						state: screen.loading
							? {state: 'loading'}
							: Option.match(Option.fromUndefinedOr(screen.outOfDate), {
									onNone: () => ({state: 'ready'}),
									onSome: text => ({retry: screen.retry, state: 'stale', text})
								}),
						title: 'Scope',
						toolbar: screen.toolbar
					},
					search: filter,
					selection: screen.selection,
					sheet: Option.getOrUndefined(
						Option.map(filter.inspected, item => ({
							actions: ui.button(host, {
								label: 'Close',
								press: (el, event) => filter.inspect(el, event, Option.none())
							}),
							body: [
								ui.paragraph(host, item.message, false),
								...ui.facts(host, {
									values: [
										{label: 'Time', value: inZone(item.time, 'millisecond')},
										{label: 'Level', value: String.capitalize(item.level)},
										{label: 'Operation', value: item.operation},
										...Option.toArray(Option.map(item.spanName, value => ({label: 'Span', value})))
									]
								})
							],
							dismiss: (el, event) => filter.inspect(el, event, Option.none()),
							label: item.operation,
							open: true
						}))
					),
					workspaceBar: 'always'
				})
			)
		}
	)
}
