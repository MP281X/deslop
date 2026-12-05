import type {Native} from '@effect/ui-native'

import {Array, Number, Option, pipe} from 'effect'

import type {PaletteAction} from '@deslop/components/model'
import {countOf} from '@deslop/runtime/shared/format'

import type {GatewayScreen} from '#app'

import type {ServerId} from './contract.ts'
import {callsChart, series} from './screen.ts'
import type {ServerRow} from './screen.ts'

import type {PhoneUi} from '#ai-proxy/iphone.ts'

export function serverRow(
	host: Native.H<never>,
	screen: GatewayScreen,
	ui: PhoneUi,
	row: ServerRow,
	entry: PaletteAction
) {
	return ui.row(host, {
		active: screen.directory.selection.id === entry.id,
		cover: ui.chip(host, {image: row.mark, problem: row.item.problem !== undefined, size: 18, symbol: 'link'}),
		item: row.item,
		select: (el, event) => entry.press(el, event)
	})
}

export function serverDetail(host: Native.H<never>, screen: GatewayScreen, ui: PhoneUi, id: ServerId) {
	return pipe(
		screen.servers.rows ?? [],
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => [ui.empty(host, {line: 'No longer connected', mark: ''})],
			onSome: (row: ServerRow) => [
				...pipe(
					Option.fromUndefinedOr(screen.mcpUsage.value),
					Option.map(window => {
						const scoped = {
							...window,
							report: Array.filter(window.report, report => report.id === id && report.generation === row.generation)
						}
						const values = series(scoped, scoped.report)
						const chart = callsChart(screen.directory.period, window.range, values)
						return ui.history(host, {
							...chart,
							pointKey: `server:${id}:${row.generation}:${chart.pointKey}`,
							summary: countOf(Number.sumAll(values)),
							title: 'Calls'
						})
					}),
					Option.toArray
				),
				...pipe(
					Option.fromUndefinedOr(row.action),
					Option.map(label =>
						ui.button(host, {disabled: screen.busy, label, press: (el, event) => screen.connect(el, event, id)})
					),
					Option.toArray
				)
			]
		})
	)
}
