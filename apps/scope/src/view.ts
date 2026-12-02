import {Array, Boolean, Function, Option, String} from 'effect'

import type {Components, LayoutStyle, TextStyle} from '@deslop/components/components'
import type {Absent, PaneLeaf, Selection} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import type {TabbedListOptions} from '@deslop/components/web'

import type {ScopeScreen} from '#app'

import {rangeLabel} from '#operations/screen.ts'
import {operationSection, picker, pickerSheet, scopeMark, sourceTabs, traceSection} from '#operations/view.ts'
import type {Chart} from '#traces/screen.ts'
import {fieldsView, waterfallView} from '#traces/view.ts'

// The pieces the hosts draw differently: the waterfall, a link, the picker's chevron and how a row's hover names it.
export type ScopeUi<H, C, S> = Components<H, C, S> & {
	chart: (host: H, screen: ScopeScreen, chart: Chart) => PaneLeaf<C>
	chevron: (host: H) => PaneLeaf<C>
	// Mono text that breaks anywhere, for attributes and logs.
	code: LayoutStyle
	entry: (host: H, id: string, title: string | Absent, row: C) => PaneLeaf<C>
	link: (host: H, screen: ScopeScreen, field: {url: string; value: string}, style: TextStyle) => PaneLeaf<C>
	listDetail: (host: H, options: TabbedListOptions<C>) => S
	listSection?: (host: H, key: string, title: string, rows: readonly PaneLeaf<C>[]) => PaneLeaf<C>
	resizable?: true
}

export function Workspace<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>, filter = '') {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (Option.isSome(screen.failure)) {
		return problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t load operations'})
	}
	const range = rangeLabel(screen.range)
	const line = Option.match(Option.fromUndefinedOr(screen.source), {
		onNone: () => `No operations in the ${range}`,
		onSome: source =>
			Boolean.match(screen.explicitSource, {
				onFalse: () => `No operations for ${source} in the ${range}`,
				onTrue: () => `No traces for ${source} in the ${range}`
			})
	})
	const empty = ui.empty(host, {
		line: Boolean.match(String.trim(filter) === '', {
			onFalse: Function.constant('No matching operations'),
			onTrue: () => line
		}),
		mark: scopeMark
	})
	const web = ui.resizable === true
	const waterfall = waterfallView(host, screen, ui)
	const fields = fieldsView(host, screen, ui, web)
	return ui.listDetail(host, {
		defaultId: screen.defaultId,
		detail: {
			content: waterfall,
			rail: {
				at: 2560,
				content: fields,
				empty: Boolean.match(screen.detail.state === 'loading', {
					onFalse: () => ui.notice(host, 'No span fields'),
					onTrue: Function.constUndefined
				}),
				label: 'Span fields',
				primaryLabel: 'Waterfall'
			},
			state: {state: 'ready'},
			toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
		},
		list: {
			empty,
			leading: ui.image(host, {pixel: true, size: 22, source: scopeMark}),
			rail: Boolean.match(web, {
				onFalse: Function.constUndefined,
				onTrue: () => ({
					at: 1600,
					content: traceSection(host, screen, ui, true),
					empty: Boolean.match(screen.loading, {
						onFalse: () => ui.section(host, 'Traces', ui.notice(host, 'No traces')),
						onTrue: Function.constUndefined
					}),
					label: 'Traces',
					primaryLabel: 'Operations'
				})
			}),
			// A failed refresh takes the place of the empty view.
			rows: Boolean.match(Array.isReadonlyArrayEmpty(screen.operations) && screen.outOfDate !== undefined, {
				onFalse: () => (activeId: Selection['id'], wide: boolean) => {
					if (Array.isReadonlyArrayEmpty(screen.operations)) return empty
					const operations = operationSection(host, screen, ui, activeId)
					if (web || !wide) return operations
					const traces = traceSection(host, screen, ui, activeId !== undefined)
					if (traces === undefined) return operations
					return [operations, traces]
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
			toolbar: screen.toolbar,
			top: picker(host, screen, ui)
		},
		resizeList: Boolean.match(web, {
			onFalse: Function.constUndefined,
			onTrue: () => ({detailMinimum: 760, label: 'Resize Scope lists', minimum: 568})
		}),
		selection: screen.selection,
		sheet: pickerSheet(host, screen, ui),
		tabs: sourceTabs(screen)
	})
}
