import {Array, Boolean, Function, Option, String} from 'effect'

import type {Selection} from '@deslop/components/model'

import type {ScopeScreen} from '#app'
import type {Failure} from '#reads'
import type {ScopeUi} from '#view'

import {rangeLabel} from '#operations/screen.ts'

// Scope's pixel-art mark, shown in the list header and the empty views.
export const scopeMark =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAE5vcrzm5qPU1dr39xYWHXekp1ZZYbS4xPLZjMjL1oaKlZ6irQv2SroAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACCSURBVDjLzc9RDoAwCANQGCqTef/zOnQmmkD91P72pQGiH4VLYdjLVCBhEUxY5hmSDgokvgDJARAZ4CLTwumCR5YMDIJAviBvCyKCFp4kBHeSACKtTtYUqNXanMRAzRw07SQC1QYw0xBs2yEcdBJecBJPa+EPF+lnKFFKUH0SWH+SHTHlBl8YUhIpAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw1UDmJAAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMKQdXpgAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDzCH9HAAAAAElFTkSuQmCC'

// Why a read shows no content, as a notice with the action that answers it.
export function failureNotice<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>, failure: Failure) {
	if (failure === 'denied') return ui.message(host, 'Access denied', [])
	const problem = screen.problem
	if (failure === 'sign-in' && problem !== undefined) {
		return ui.message(
			host,
			Boolean.match(ui.leaves && problem.signIn && !problem.signInFailed, {
				onFalse: () => problem.text,
				onTrue: Function.constant('Signing in…')
			}),
			[ui.button(host, {label: 'Sign in', press: screen.authenticate})]
		)
	}
	return ui.message(host, 'Couldn’t load', [ui.button(host, {label: 'Retry', press: screen.retry})])
}

function letterChip<H, C, S>(host: H, ui: ScopeUi<H, C, S>, name: string) {
	return ui.chip(host, {text: String.toUpperCase(String.slice(0, 1)(name))})
}

// The tile above the list: the chosen app and the time frame, opening the apps to choose from.
export function picker<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>) {
	if (screen.source === undefined || Option.isSome(screen.failure)) return undefined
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
		body: ui.section(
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
		dismiss: screen.closePicker,
		height: 0.5,
		label: 'Apps',
		open: true
	} as const
}

// The chosen app's operations and, beside a trace's detail, the chosen operation's traces, each row one a hover can name.
export function listSections<H, C, S>(
	host: H,
	screen: ScopeScreen,
	ui: ScopeUi<H, C, S>,
	activeId: Selection['id'],
	wide: boolean
) {
	const operations = Array.map(screen.operations, row =>
		ui.entry(
			host,
			row.item.id,
			Boolean.match(row.failed, {onFalse: () => row.item.title, onTrue: () => row.hint}),
			ui.row(host, {
				active: row.item.id === activeId,
				cover: ui.chip(host, {
					problem: row.failed,
					symbol: Boolean.match(row.failed, {
						onFalse: Function.constant('square.stack' as const),
						onTrue: Function.constant('exclamationmark.circle' as const)
					})
				}),
				item: row.item,
				select: screen.selection.select
			})
		)
	)
	const traces = Array.map(screen.traces, item =>
		ui.entry(
			host,
			item.id,
			item.problem?.reason,
			ui.row(host, {
				active: activeId !== undefined && item.id === screen.activeTrace,
				item,
				select: screen.selection.select
			})
		)
	)
	return [
		ui.section(host, '', ui.view(host, {key: 'operations'}, operations)),
		...Boolean.match(wide && Array.isReadonlyArrayNonEmpty(traces), {
			onFalse: Array.empty,
			onTrue: () => [ui.section(host, 'Traces', ui.view(host, {key: 'traces'}, traces))]
		})
	]
}
