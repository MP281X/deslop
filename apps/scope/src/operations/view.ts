import {Array, Boolean, Function, String, Option} from 'effect'

import type {Selection} from '@deslop/components/model'
import {workbenchStyles} from '@deslop/components/styles'
import type {TabsOptions} from '@deslop/components/web'

import type {ScopeScreen} from '#app'
import type {ScopeUi} from '#view'

import {problemDot, rangeLabel} from '#operations/screen.ts'

// Scope's pixel-art mark, shown in the list header and the empty views.
export const scopeMark =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAE5vcrzm5qPU1dr39xYWHXekp1ZZYbS4xPLZjMjL1oaKlZ6irQv2SroAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACCSURBVDjLzc9RDoAwCANQGCqTef/zOnQmmkD91P72pQGiH4VLYdjLVCBhEUxY5hmSDgokvgDJARAZ4CLTwumCR5YMDIJAviBvCyKCFp4kBHeSACKtTtYUqNXanMRAzRw07SQC1QYw0xBs2yEcdBJecBJPa+EPF+lnKFFKUH0SWH+SHTHlBl8YUhIpAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw1UDmJAAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMKQdXpgAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDzCH9HAAAAAElFTkSuQmCC'

function letterChip<H, C, S>(host: H, ui: ScopeUi<H, C, S>, name: string) {
	return ui.chip(host, {text: String.toUpperCase(String.slice(0, 1)(name))})
}

export function sourceTabs(screen: ScopeScreen) {
	if (!screen.showSourceTabs || !Array.isReadonlyArrayNonEmpty(screen.apps)) return undefined
	return {
		id: 'scope-sources',
		items: Array.map(screen.apps, app => ({active: app.active, id: app.id, label: app.name})),
		label: 'Apps',
		select: screen.pickApp
	} satisfies TabsOptions
}

// The tile above the list: the chosen app and the time frame, opening the apps to choose from.
export function picker<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>) {
	if (screen.showSourceTabs || screen.source === undefined) return undefined
	return ui.section(
		host,
		'',
		ui.row(host, {
			active: false,
			cover: letterChip(host, ui, screen.source),
			item: {id: 'apps', line: rangeLabel(screen.range), title: screen.source},
			select: screen.openPicker,
			trailing: ui.chevron(host)
		})
	)
}

export function pickerSheet<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>) {
	if (!screen.picking) return undefined
	return {
		body: [
			ui.section(
				host,
				'',
				ui.view(
					host,
					{key: 'apps'},
					Array.map(screen.apps, app =>
						ui.row(host, {
							active: app.active,
							cover: letterChip(host, ui, app.name),
							item: {id: app.id, line: '', title: app.name},
							select: screen.pickApp
						})
					)
				)
			),
			ui.button(host, {label: 'Close', press: screen.closePicker})
		],
		dismiss: screen.closePicker,
		height: 0.5,
		label: 'Apps',
		open: true
	} as const
}

export function operationSection<H, C, S>(
	host: H,
	screen: ScopeScreen,
	ui: ScopeUi<H, C, S>,
	activeId: Selection['id']
) {
	function columns(count: string, latency: string, heading?: string) {
		if (ui.operationColumns !== undefined) return ui.operationColumns(host, count, latency, heading)
		const font = Boolean.match(heading === undefined, {
			onFalse: () => workbenchStyles.line,
			onTrue: () => ({...workbenchStyles.figure, fontFamily: 'ui-monospace, monospace'})
		})
		return ui.view(
			host,
			{
				style: {
					alignItems: 'baseline',
					display: 'flex',
					flexDirection: 'row',
					gap: 8,
					paddingInline: Boolean.match(heading === undefined, {
						onFalse: () => workbenchStyles.row.paddingInline,
						onTrue: Function.constant(0)
					})
				}
			},
			[
				...Option.toArray(
					Option.map(Option.fromUndefinedOr(heading), text => ui.text(host, {...workbenchStyles.line, flex: 1}, text))
				),
				ui.text(host, font, count),
				ui.text(host, {...font, minWidth: 52, textAlign: 'right'}, latency)
			]
		)
	}
	const operations = Array.map(screen.operations, row =>
		ui.entry(
			host,
			row.item.id,
			Boolean.match(row.failed, {onFalse: () => row.item.title, onTrue: () => row.hint}),
			ui.row(host, {
				active: row.item.id === activeId,
				item: {...row.item, ...problemDot(row.failed, row.hint)},
				select: screen.selection.select,
				trailing: columns(row.count, row.latency)
			})
		)
	)
	const heading = columns('Failures / total', 'p50', 'Operations')
	if (ui.listSection !== undefined) return ui.listSection(host, 'operations', '', [heading, ...operations])
	return ui.section(host, '', ui.view(host, {key: 'operations'}, [heading, ...operations]))
}

export function traceSection<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>, active: boolean) {
	if (!Array.isReadonlyArrayNonEmpty(screen.traces)) return undefined
	const traces = Array.map(screen.traces, item =>
		ui.entry(
			host,
			item.id,
			item.problem?.reason,
			ui.row(host, {active: active && item.id === screen.activeTrace, item, select: screen.selection.select})
		)
	)
	if (ui.listSection !== undefined) return ui.listSection(host, 'traces', 'Traces', traces)
	return ui.section(host, 'Traces', ui.view(host, {key: 'traces'}, traces))
}
