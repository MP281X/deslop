import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {Components, LayoutStyle, TextStyle} from '@deslop/components/components'
import type {Absent, PaletteAction, PaneLeaf, Selection} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import type {TabbedListOptions} from '@deslop/components/web'
import {clockOf} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'

import {rangeLabel} from '#operations/screen.ts'
import {operationSection, picker, pickerSheet, MARKS, sourceFilters, traceSection} from '#operations/view.ts'
import type {BrowserParts} from '#search/screen.ts'
import {fieldsView, waterfallView} from '#telemetry/view.ts'
import type {Chart} from '#traces/screen.ts'

// The pieces the hosts draw differently: the waterfall, a link, the picker's chevron and how a row's hover names it.
export type ScopeUi<H, C, S> = Components<H, C, S> & {
	chart: (host: H, screen: ScopeScreen, chart: Chart) => PaneLeaf<C>
	flat?: boolean
	footer?: (host: H, screen: ScopeScreen, filter: BrowserParts) => PaneLeaf<C>
	chevron: (host: H) => PaneLeaf<C>
	// Mono text that breaks anywhere, for attributes and logs.
	code: LayoutStyle
	hideColdTrace?: boolean
	operationColumns?: (host: H, count: string, latency: string, heading?: string) => PaneLeaf<C>
	entry: (host: H, id: string, title: string | Absent, row: C) => PaneLeaf<C>
	link: (host: H, screen: ScopeScreen, field: {url: string; value: string}, style: TextStyle) => PaneLeaf<C>
	listDetail: (host: H, options: TabbedListOptions<C>) => S
	listSection?: (host: H, key: string, title: string, rows: readonly PaneLeaf<C>[]) => PaneLeaf<C>
	// The Operations/Logs switch, which the web draws as one segmented control.
	modes?: (host: H, filter: BrowserParts) => PaneLeaf<C>
	resizable?: true
}

export function Workspace<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>, filter: BrowserParts) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (Option.isSome(screen.failure)) {
		return problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t load operations'})
	}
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
		onSome: source => `No traces for ${source} in the ${range}`
	})
	const empty = ui.empty(host, {
		line: Boolean.match(quiet || query === '', {
			onFalse: Function.constant('No matching operations'),
			onTrue: () => line
		}),
		mark: MARKS.scope
	})
	const web = ui.resizable === true
	const waterfall = waterfallView(host, screen, ui)
	const footer = ui.footer?.(host, screen, filter)
	const fields = fieldsView(host, screen, ui, web && ui.flat !== true)
	return ui.listDetail(host, {
		defaultId: screen.defaultId,
		detail: Boolean.match(quiet || (filter.logs && screen.selection.id === undefined), {
			onFalse: () => ({
				content: Boolean.match(web && ui.flat === true, {
					onFalse: () => waterfall,
					onTrue: () => [...waterfall, ...(fields ?? [])]
				}),
				rail: Boolean.match(web && ui.flat === true, {
					onFalse: () => ({
						at: 2560,
						content: fields,
						empty: Boolean.match(screen.detail.state === 'loading', {
							onFalse: () => ui.notice(host, 'No span fields'),
							onTrue: Function.constUndefined
						}),
						label: 'Span fields',
						primaryLabel: 'Waterfall'
					}),
					onTrue: Function.constUndefined
				}),
				state: {state: 'ready'} as const,
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			}),
			onTrue: Function.constUndefined
		}),
		list: {
			commands: Boolean.match(web, {
				onFalse: Function.constUndefined,
				onTrue: () =>
					[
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
					] satisfies readonly PaletteAction[]
			}),
			empty,
			leading: ui.image(host, {pixel: true, size: 22, source: MARKS.scope}),
			rail: Boolean.match(web && ui.flat !== true && !quiet && !filter.logs, {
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
					if (filter.logs) {
						if (query === '') return ui.notice(host, 'Search log text')
						if (filter.failed) return ui.notice(host, 'Couldn’t search logs', screen.retry)
						if (filter.loading) return ui.skeleton(host)
						if (Array.isReadonlyArrayEmpty(filter.rows)) return ui.notice(host, 'No matching logs')
						return Array.map(filter.rows, row =>
							ui.row(host, {
								active: false,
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
					const section = operationSection(host, {...screen, operations}, ui, activeId)
					if (web || !wide || ui.flat === true) return section
					const traces = traceSection(host, screen, ui, activeId !== undefined)
					if (traces === undefined) return section
					return [section, traces]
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
			top: ui.view(host, {}, [
				...Option.toArray(Option.fromUndefinedOr(picker(host, screen, ui))),
				...Option.match(Option.fromUndefinedOr(ui.modes), {
					onNone: () => [
						ui.view(host, {style: {display: 'flex', flexDirection: 'row', gap: 8}}, [
							ui.button(host, {
								disabled: !filter.logs,
								label: 'Operations',
								press: (el, event) => filter.changeMode(el, event, false)
							}),
							ui.button(host, {
								disabled: filter.logs,
								label: 'Logs',
								press: (el, event) => filter.changeMode(el, event, true)
							})
						])
					],
					onSome: modes => [modes(host, filter)]
				})
			])
		},
		...(footer !== undefined && {listFooter: footer}),
		resizeList: Boolean.match(web && ui.flat !== true, {
			onFalse: Function.constUndefined,
			onTrue: () => ({detailMinimum: 760, label: 'Resize Scope lists', minimum: 568})
		}),
		search: filter,
		selection: screen.selection,
		sheet: Option.match(Option.fromUndefinedOr(filter.inspected), {
			onNone: () => pickerSheet(host, screen, ui),
			onSome: item => ({
				body: [ui.paragraph(host, item.message)],
				dismiss: (el, event) => filter.inspect(el, event),
				label: item.operation,
				open: true
			})
		})
	})
}
