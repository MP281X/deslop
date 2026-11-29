import {Array, Option} from 'effect'

import type {Components, LayoutStyle, TextStyle} from '@deslop/components/components'
import type {Absent, PaneLeaf} from '@deslop/components/model'

import type {ScopeScreen} from '#app'

import {failureNotice, listSections, picker, pickerSheet, scopeMark} from '#operations/view.ts'
import type {Chart} from '#traces/screen.ts'
import {detailView} from '#traces/view.ts'

// The pieces the hosts draw differently: the waterfall, a link, the picker's chevron and how a row's hover names it.
export type ScopeUi<H, C, S> = Components<H, C, S> & {
	chart: (host: H, screen: ScopeScreen, chart: Chart) => PaneLeaf<C>
	chevron: (host: H) => PaneLeaf<C>
	// Mono text that breaks anywhere, for attributes and logs.
	code: LayoutStyle
	entry: (host: H, id: string, title: string | Absent, row: C) => PaneLeaf<C>
	// Whether the page leaves for Auth by itself, so a sign-in the server asks for reads as under way.
	leaves: boolean
	link: (host: H, screen: ScopeScreen, field: {url: string; value: string}, style: TextStyle) => PaneLeaf<C>
}

export function Workspace<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>) {
	const empty = ui.empty(host, {line: 'No operations', mark: scopeMark})
	return ui.listDetail(host, {
		defaultId: screen.defaultId,
		...Option.match(screen.failure, {onNone: () => ({detail: detailView(host, screen, ui)}), onSome: () => ({})}),
		detailToolbar: screen.detailToolbar,
		empty,
		header: picker(host, screen, ui),
		list: (activeId, wide) => {
			const failure = Option.getOrUndefined(screen.failure)
			if (failure !== undefined) return failureNotice(host, screen, ui, failure)
			if (Array.isReadonlyArrayEmpty(screen.operations)) return empty
			return listSections(host, screen, ui, activeId, wide)
		},
		loading: screen.loading,
		mark: scopeMark,
		name: 'Scope',
		selection: screen.selection,
		sheet: pickerSheet(host, screen, ui),
		toolbar: screen.toolbar
	})
}
