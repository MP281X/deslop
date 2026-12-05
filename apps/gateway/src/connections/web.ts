import {Array, Boolean, Number, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {PaletteAction} from '@deslop/components/model'
import {LogoTile} from '@deslop/components/web/tile'
import {countOf} from '@deslop/runtime/shared/format'

import type {GatewayScreen} from '#app'

import type {ServerId} from './contract.ts'
import {callsChart, series} from './screen.ts'
import type {ServerRow} from './screen.ts'

import type {WebUi} from '#ai-proxy/web.ts'
import {DirectoryPane} from '#gateway/screen.ts'

function tile(host: Html.H<never>, row: ServerRow) {
	return LogoTile(host, {...row.mark, symbol: 'link', tint: 'currentColor'})
}

// A server's row, with the action that fixes it beside the row when it needs one.
export function serverRow(host: Html.H<never>, screen: GatewayScreen, ui: WebUi, row: ServerRow, entry: PaletteAction) {
	const link = ui.row(host, {
		active: screen.directory.selection.id === entry.id,
		cover: tile(host, row),
		href: screen.directory.href(DirectoryPane.cases.Server.make({id: row.id})),
		item: row.item,
		select: (el, event) => entry.press(el, event)
	})
	if (row.action === undefined) return link
	return ui.rowWithAction(
		host,
		row.id,
		link,
		ui.button(host, {disabled: screen.busy, label: row.action, press: (el, event) => screen.connect(el, event, row.id)})
	)
}

// A server's page: its name, how it is connected and the action that mends it, then its calls once read. Until the directory is read nothing claims the server is gone.
export function serverDetail(host: Html.H<never>, screen: GatewayScreen, ui: WebUi, id: ServerId) {
	return pipe(
		screen.servers.rows ?? [],
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => {
				if (screen.servers.rows === undefined) {
					return Boolean.match(screen.servers.problem === undefined, {
						onFalse: Array.empty,
						onTrue: () => [ui.message(host, 'Loading server…', [])]
					})
				}
				return [ui.empty(host, {line: 'No longer connected', mark: ''})]
			},
			onSome: (row: ServerRow) => [
				ui.headline(host, {
					...(row.item.problem !== undefined && {dot: 'error' as const}),
					lead: tile(host, row),
					line: Array.join([row.state, row.detail], ' · '),
					title: row.item.title
				}),
				...pipe(
					Option.fromUndefinedOr(row.action),
					Option.map(label =>
						ui.button(host, {disabled: screen.busy, label, press: (el, event) => screen.connect(el, event, id)})
					),
					Option.toArray
				),
				...Option.match(Option.fromUndefinedOr(screen.mcpUsage.value), {
					onNone: () =>
						Boolean.match(screen.mcpUsage.problem === undefined, {
							onFalse: Array.empty,
							onTrue: () => [ui.message(host, 'Loading calls…', [])]
						}),
					onSome: window => {
						const scoped = {
							...window,
							report: Array.filter(window.report, report => report.id === id && report.generation === row.generation)
						}
						const values = series(scoped, scoped.report)
						const chart = callsChart(screen.directory.period, window.range, values)
						return [
							ui.history(host, {
								...chart,
								pointKey: `server:${id}:${row.generation}:${chart.pointKey}`,
								summary: countOf(Number.sumAll(values)),
								title: 'Calls'
							})
						]
					}
				})
			]
		})
	)
}
