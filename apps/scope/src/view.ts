import {Array, Boolean, Function, Option} from 'effect'

import type {Components, LayoutStyle, TextStyle} from '@deslop/components/components'
import type {Absent, PaneLeaf, Selection} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'

import type {ScopeScreen} from '#app'

import {rangeLabel} from '#operations/screen.ts'
import {listSections, picker, pickerSheet, scopeMark} from '#operations/view.ts'
import type {Chart} from '#traces/screen.ts'
import {detailView} from '#traces/view.ts'

// The pieces the hosts draw differently: the waterfall, a link, the picker's chevron and how a row's hover names it.
export type ScopeUi<H, C, S> = Components<H, C, S> & {
	chart: (host: H, screen: ScopeScreen, chart: Chart) => PaneLeaf<C>
	chevron: (host: H) => PaneLeaf<C>
	// Mono text that breaks anywhere, for attributes and logs.
	code: LayoutStyle
	entry: (host: H, id: string, title: string | Absent, row: C) => PaneLeaf<C>
	link: (host: H, screen: ScopeScreen, field: {url: string; value: string}, style: TextStyle) => PaneLeaf<C>
}

export function Workspace<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (Option.isSome(screen.failure)) {
		return problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t load operations'})
	}
	const range = rangeLabel(screen.range)
	const line = Option.match(Option.fromUndefinedOr(screen.source), {
		onNone: () => `No operations in the ${range}`,
		onSome: source => `No operations for ${source} in the ${range}`
	})
	const empty = ui.empty(host, {line, mark: scopeMark})
	return ui.listDetail(host, {
		defaultId: screen.defaultId,
		detail: detailView(host, screen, ui),
		detailToolbar: screen.detailToolbar,
		empty,
		header: picker(host, screen, ui),
		// A failed refresh takes the place of the empty view.
		list: Boolean.match(Array.isReadonlyArrayEmpty(screen.operations) && screen.outOfDate !== undefined, {
			onFalse: () => (activeId: Selection['id'], wide: boolean) => {
				if (Array.isReadonlyArrayEmpty(screen.operations)) return empty
				return listSections(host, screen, ui, activeId, wide)
			},
			onTrue: Function.constUndefined
		}),
		loading: screen.loading,
		mark: scopeMark,
		name: 'Scope',
		selection: screen.selection,
		sheet: pickerSheet(host, screen, ui),
		stale: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.outOfDate), text => ({retry: screen.retry, text}))
		),
		toolbar: screen.toolbar
	})
}
