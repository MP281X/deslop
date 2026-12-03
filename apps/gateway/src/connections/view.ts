import {Array, Number, Option, pipe} from 'effect'

import {countOf} from '@deslop/runtime/shared/format'

import type {GatewayScreen} from '#app'
import type {GatewayUi} from '#view'

import type {ServerId} from './contract.ts'
import {callsSeries} from './screen.ts'
import type {ServerRow} from './screen.ts'

import {DirectoryPane, paneId} from '#gateway/screen.ts'
import {callsChart} from '#usage/screen.ts'

export function serverRow<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>, row: ServerRow) {
	const pane = DirectoryPane.cases.Server.make({id: row.id})
	return ui.row(host, {
		active: screen.directory.selection.id === paneId(pane),
		cover: ui.chip(host, {problem: row.item.problem !== undefined, size: 18, symbol: 'link'}),
		item: row.item,
		select: (element, event) => screen.directory.open(element, event, pane)
	})
}

export function serverDetail<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>, id: ServerId) {
	return pipe(
		screen.servers.rows ?? [],
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => [ui.empty(host, {line: 'No longer connected', mark: ''})],
			onSome: (row: ServerRow) => [
				...pipe(
					Option.fromUndefinedOr(screen.mcpUsage.value),
					Option.map(window => {
						const values = callsSeries({
							...window,
							report: Array.filter(window.report, report => report.id === id && report.generation === row.generation)
						})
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
