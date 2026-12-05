import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Components} from '@deslop/components/components'
import type {PaletteAction, PaneLeaf, Selection} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {ListDetail, Segmented} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {clockOf} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'

import {MARKS} from '#activity/screen.ts'
import {ScopeHeader, ScopeHome, scopeFigures} from '#activity/web.ts'
import {fieldsView, waterfallView} from '#detail/web.ts'
import {sourceFilters} from '#directory/screen.ts'
import {appFilter, operationList, runList} from '#directory/web.ts'
import {rangeLabel} from '#operations/screen.ts'
import type {BrowserParts} from '#search/screen.ts'

export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = Components<Html.H<never>, WebLeaf, View.Content<never>>

const ui: WebUi = webComponents<never>({hue: hues.scope})

// The web's list and detail side by side, or with no operation chosen and the list not asked for the home.
export function WebWorkspace(host: Html.H<never>, source: ScopeScreen, filter: BrowserParts) {
	const screen = {
		...source,
		detailToolbar: Array.filter(source.detailToolbar, action => action.id !== 'ranges'),
		toolbar: {
			...source.toolbar,
			// The range menu's items join the command palette, which the keyboard reaches.
			actions: Array.map(source.toolbar.actions, action => {
				if (action.id !== 'ranges' || action.menu === undefined) return action
				return {...action, menu: Array.map(action.menu, item => ({...item, palette: true}))}
			})
		}
	}
	const header = ScopeHeader(host, source, scopeFigures(source))
	const problem = shellProblem<Html.H<never>, WebLeaf, View.Content<never>>(host, ui, screen, header)
	if (problem !== undefined) return problem
	if (Option.isSome(screen.failure)) {
		return problemScreen<Html.H<never>, WebLeaf, View.Content<never>>(host, ui, {
			header,
			retry: screen.retry,
			text: 'Couldn’t load operations'
		})
	}
	if (screen.selection.id === undefined && !screen.listed) return ScopeHome(host, source)
	const query = String.toLowerCase(String.trim(filter.value))
	const operations = Array.filter(screen.operations, row => String.includes(String.toLowerCase(row.item.title), query))
	const quiet =
		!filter.logs &&
		!screen.loading &&
		screen.outOfDate === undefined &&
		screen.detail.state === 'empty' &&
		Array.isReadonlyArrayEmpty(screen.operations)
	const range = rangeLabel(screen.range)
	const line = Option.match(Option.fromUndefinedOr(screen.directorySource), {
		onNone: () => `No operations in the ${range}`,
		onSome: name => `No traces for ${name} in the ${range}`
	})
	const empty = ui.empty(host, {
		line: Boolean.match(quiet || query === '', {
			onFalse: Function.constant('No matching operations'),
			onTrue: () => line
		}),
		mark: MARKS.scope
	})
	return host.div.class('design-trace-workspace').children(
		ListDetail<never, never>(host, {
			defaultId: screen.defaultId,
			detail: Boolean.match(quiet || (filter.logs && screen.selection.id === undefined), {
				onFalse: () => ({
					content: [...waterfallView(host, screen, ui), ...(fieldsView(host, screen, ui) ?? [])],
					state: {state: 'ready'} as const
				}),
				onTrue: Function.constUndefined
			}),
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
							(el, event, idOf) => filter.changeMode(el, event, idOf(undefined) === 'logs')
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
				commands: [
					...Array.map(sourceFilters(screen), app => ({id: app.id, label: app.name, press: app.press})),
					...Boolean.match(filter.logs, {
						onFalse: () =>
							Array.map(
								operations,
								row =>
									({
										id: row.item.id,
										label: row.item.title,
										press: (el, event) => screen.selection.select(el, event, row.item.id)
									}) satisfies PaletteAction
							),
						onTrue: Array.empty
					})
				] satisfies readonly PaletteAction[],
				empty,
				// A failed refresh takes the place of the empty view.
				rows: Boolean.match(Array.isReadonlyArrayEmpty(screen.operations) && screen.outOfDate !== undefined, {
					onFalse: () => (activeId: Selection['id']) => {
						const runs = Boolean.match(screen.depth > 0, {
							onFalse: Function.constUndefined,
							onTrue: () => runList(host, ui, screen)
						})
						if (runs !== undefined) return runs
						if (filter.logs) {
							if (query === '') return ui.notice(host, 'Search log text')
							if (filter.failed) return ui.notice(host, 'Couldn’t search logs', screen.retry)
							if (filter.loading) return ui.skeleton(host)
							if (Array.isReadonlyArrayEmpty(filter.rows)) return ui.notice(host, 'No matching logs')
							return Array.map(filter.rows, row =>
								ui.row(host, {
									active: false,
									href: Option.getOrUndefined(Option.map(row.trace, trace => screen.links.log(trace, row.span))),
									item: {
										id: `log:${row.id}`,
										line: pipe(
											[
												clockOf(row.time, 'millisecond'),
												row.level,
												Option.match(row.spanName, {
													onNone: () => row.operation,
													onSome: name => `${name} · ${row.operation}`
												})
											],
											Array.filter(String.isNonEmpty),
											Array.join(' · ')
										),
										title: row.message
									},
									select: (el, event) =>
										Option.match(row.trace, {
											onNone: () => filter.inspect(el, event, row),
											onSome: trace => screen.logTarget(el, event, trace, row.span)
										})
								})
							)
						}
						if (Array.isReadonlyArrayEmpty(operations)) return empty
						return operationList(host, ui, screen, operations, activeId)
					},
					onTrue: Function.constUndefined
				}),
				state: Boolean.match(screen.loading, {
					onFalse: () =>
						Option.match(Option.fromUndefinedOr(screen.outOfDate), {
							onNone: () => ({state: 'ready'}),
							onSome: text => ({retry: screen.retry, state: 'stale', text})
						}),
					onTrue: () => ({state: 'loading'})
				}),
				title: 'Scope',
				toolbar: screen.toolbar
			},
			search: filter,
			selection: screen.selection,
			sheet: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(filter.inspected), item => ({
					actions: ui.button(host, {label: 'Close', press: (el, event) => filter.inspect(el, event)}),
					body: [
						ui.paragraph(host, item.message),
						...ui.facts(host, {
							values: [
								{label: 'Time', value: clockOf(item.time, 'millisecond')},
								{label: 'Level', value: String.capitalize(item.level)},
								{label: 'Operation', value: item.operation},
								...Option.toArray(Option.map(item.spanName, value => ({label: 'Span', value})))
							]
						})
					],
					dismiss: (el, event) => filter.inspect(el, event),
					label: item.operation,
					open: true
				}))
			),
			workspaceBar: 'always'
		})
	)
}
