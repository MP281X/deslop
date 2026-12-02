import {Array, Boolean, Function, Option, pipe} from 'effect'

import {styles} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'
import type {GatewayUi} from '#view'

import type {ServerRow} from './screen.ts'

import {CHART_NOW} from '#usage/screen.ts'

export function serverRow<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>, row: ServerRow) {
	const active = screen.servers.open === row.id
	const drawn = ui.row(host, {
		active,
		chevron: Boolean.match(active, {
			onFalse: Function.constant('right' as const),
			onTrue: Function.constant('down' as const)
		}),
		cover: ui.chip(host, {problem: row.item.problem !== undefined, symbol: 'link'}),
		item: row.item,
		select: (element, event) => screen.servers.toggle(element, event, row.id),
		trailing: pipe(
			Option.fromUndefinedOr(row.trend),
			Option.filter(() => ui.mark !== undefined || row.action === undefined),
			Option.map(readings => ui.sparkline(host, {now: CHART_NOW, readings})),
			Option.getOrUndefined
		)
	})
	const control = pipe(
		Option.fromUndefinedOr(row.action),
		Option.map(action =>
			ui.button(host, {
				description: `${action} ${row.item.title}`,
				disabled: screen.busy,
				label: action,
				press: (element, event) => screen.connect(element, event, row.id)
			})
		),
		Option.getOrUndefined
	)
	const line = Boolean.match(control === undefined, {
		onFalse: () => ui.rowWithAction(host, row.id, drawn, control),
		onTrue: Function.constant(drawn)
	})
	if (!active) return [line]
	function expanded(content: C) {
		return [line, ui.view(host, {key: `tools:${row.id}`}, [content])]
	}
	if (screen.servers.tools?.loading === true) return expanded(ui.notice(host, 'Loading tools…'))
	if (screen.servers.tools?.problem !== undefined) {
		return expanded(
			ui.notice(
				host,
				screen.servers.tools.problem,
				Boolean.match(screen.servers.tools.retry, {onFalse: Function.constUndefined, onTrue: () => screen.retry})
			)
		)
	}
	const names = Option.getOrUndefined(screen.servers.tools?.value ?? Option.none())
	if (names === undefined) return expanded(ui.notice(host, 'Tools unavailable'))
	if (Array.isReadonlyArrayEmpty(names)) return expanded(ui.notice(host, 'No tools'))
	return expanded(
		ui.view(host, {style: styles.rows}, [ui.caption(host, 'Tools'), ui.logs(host, Array.join(names, '\n'))])
	)
}
