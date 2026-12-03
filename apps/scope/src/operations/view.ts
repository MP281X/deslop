import {Array, Boolean, Function, String, Option, Record} from 'effect'

import type {Press, Selection} from '@deslop/components/model'
import {workbenchStyles} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'
import type {ScopeUi} from '#view'

import {problemDot, rangeLabel} from '#operations/screen.ts'

export const MARKS = {
	auth: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAFZZYbS4xMjL1oaKldzf5kNNYbK+2cnR5ZyrynB9mRYWHYeVsjrhxtAAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACMSURBVDjLxc1JDsMwCEDRQFwG2/c/b4vtpJECdFGpZcHmP8G2/XYAIAeI+54RQMwJYClGHh9AKREga6b8J8SMhZleJ8DPE9h2AIlYW4AcoDLJukN3oCeZj+gO9HKFpZIDTiK1uqC1QSxHoNmVGgJtY38DNAa958BET8GVBOBNQnCQkd2+SJInSfM/5gnFjAqHEobgPwAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMNVA5iQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDCkHV6YAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw8wh/RwAAAABJRU5ErkJggg==',
	deploy:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAC1AZpeu41tbbLLB6EpKXn6c2CQkNVRvpRYWHfLZjLS4xGuHvs6PcYoAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACBSURBVDjL3dE7EoAgDEVRouGn7H+9EiIQBkKvKblnXoMxvzs4DthnOthnjXA+8y1Jz2sCiPRmrUbAYSFWI+DcSLynjgEaiDF24kvHECS4rthWapbA0UZbefMIMrlvXqlZgJSY8EqYAInUVxZAEgUI0gBMP/ISJXei5ko2mck2f/Qe0lcHdT1JQZkAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII=',
	gateway:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAhUExURQAAAB4eK1tbbG1seSQkNUpKXl8sRdJ+md+VqZxUczg4Sla3Ns4AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACSSURBVDjLzdBLDsQgCABQAUXr/Q9c0MRai3TRZDKsjLzwC+FfApDIyxPFGMEBSfKIuCcpJUL0SHolwPmFcM4+4VyOwyMNsNOogcIzAVhBkbiIHO/Z4iJ6OwNwJ7rRevwOQiftvYyJ+okqhXR8v2TVz16U2QCh1jqamkBqjL1t8Bz4AxgbbWLeyI55o10NcPO/jhP26gYCqnTVogAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMNVA5iQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDCkHV6YAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw8wh/RwAAAABJRU5ErkJggg==',
	opm: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII=',
	portfolio:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAJUExURQAAAP1zVwUFBckRjCIAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAABsSURBVDjLndFREoAgCARQlvsfusYoMVsC+NN9jqAiXwXoWcJrA7a8d0fcAbYL0sGMoR3g4gGi8xzMuAOu96MXrHEPAA5IHQAL2F0FzE5L4OU0HoU/Ve4vgvMpYO3z/4iAG18JCONf4Np/VA4cgRoCtKdBfDUAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII=',
	scope:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAE5vcrzm5qPU1dr39xYWHXekp1ZZYbS4xPLZjMjL1oaKlZ6irQv2SroAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACCSURBVDjLzc9RDoAwCANQGCqTef/zOnQmmkD91P72pQGiH4VLYdjLVCBhEUxY5hmSDgokvgDJARAZ4CLTwumCR5YMDIJAviBvCyKCFp4kBHeSACKtTtYUqNXanMRAzRw07SQC1QYw0xBs2yEcdBJecBJPa+EPF+lnKFFKUH0SWH+SHTHlBl8YUhIpAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw1UDmJAAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMKQdXpgAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDzCH9HAAAAAElFTkSuQmCC',
	stash:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAhUExURQAAAH9hOvbXovj16v/tz+bDhLiSW9Csc8C9rZxUc9J+mVvd2yMAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAAB3SURBVDjL5dJHEoAgDEBRQgnE+x9YkJZowL1m+x9lGIz54QDss80D+7wmI+tEZIXM4PI8CXjvR9YIhFCJk8IyIMlVPWLfA2LgpOeE44wYOWk5JcuuKUjORJTmETdSVh9EsnNSdseclfesBBd5kHVuBN9+xT5/dE7LnwQaoX9t7gAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMNVA5iQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDCkHV6YAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw8wh/RwAAAABJRU5ErkJggg==',
	trips:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAwUExURQAAAB4eK1tbbEpKXm1seYlFKrS4xP6+l4aKlSQkNf+gZv/ZwctxRR8eJkNDTllYZFPcmfIAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACESURBVDjLzdIxDsAgCAXQ2qpYBbz/bYvUdKkwy+DyX34wehx7TTiDD64YfZKySxJALsUkEisAEHIvQG1tglzuJahKZk1agkm05k9q/cjIoeEC4NfSEE0wCKID5MBdAUV+72CC3skFQuRJXfC+upbIMJv/RkFnssBYl4nsXNd14rnuXvMA51cL2IyqEO0AAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='
} satisfies Record<string, string>

export function sourceMark(app: string) {
	return Option.getOrUndefined(Record.get<string, string>(MARKS, app))
}

function letterChip<H, C, S>(host: H, ui: ScopeUi<H, C, S>, name: string) {
	return ui.chip(host, {text: String.toUpperCase(String.slice(name, 0, 1))})
}

export function sourceFilters(screen: ScopeScreen) {
	return Array.map(
		[{active: screen.directorySource === undefined, id: 'all-apps', name: 'All'}, ...screen.apps],
		app => ({...app, press: ((el, event) => screen.pickApp(el, event, app.id)) satisfies Press})
	)
}

// The tile above the list: the chosen app and the time frame, opening the apps to choose from.
export function picker<H, C, S>(host: H, screen: ScopeScreen, ui: ScopeUi<H, C, S>) {
	if (ui.flat === true) return undefined
	const source = screen.directorySource ?? 'All apps'
	return ui.section(
		host,
		'',
		ui.row(host, {
			active: false,
			cover: letterChip(host, ui, source),
			item: {id: 'apps', line: rangeLabel(screen.range), title: source},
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
					Array.map(sourceFilters(screen), app =>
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
				item: {
					...row.item,
					...Boolean.match(ui.flat === true, {onFalse: () => ({}), onTrue: () => ({line: ''})}),
					...problemDot(
						row.failed,
						Boolean.match(ui.flat === true, {onFalse: () => row.hint, onTrue: Function.constant('')})
					)
				},
				...Boolean.match(ui.flat === true, {
					onFalse: () => ({trailing: columns(row.count, row.latency)}),
					onTrue: () =>
						Option.match(Option.fromUndefinedOr(sourceMark(row.key.app)), {
							onNone: () => ({cover: letterChip(host, ui, row.key.app)}),
							onSome: source => ({logo: source})
						})
				}),
				select: screen.selection.select
			})
		)
	)
	if (ui.flat === true) return ui.view(host, {key: 'operations'}, operations)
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
