import type {View} from '@effect/ui'

import {Boolean, Function, Option, pipe} from 'effect'

import type {GatewayScreen} from '#app'
import type {GatewayUi} from '#view'

import type {ServerRow} from './screen.ts'

export function serverRow<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>, row: ServerRow) {
	const error = screen.connectError(row.id)
	function press<B extends View.PartTarget<string>>(element: B, event: string) {
		return screen.connect(element, event, row.id)
	}
	const drawn = ui.row(host, {
		active: false,
		cover: ui.chip(host, {problem: row.item.problem !== undefined, symbol: 'link'}),
		item: row.item,
		trailing: pipe(
			Option.fromUndefinedOr(row.action),
			Option.filter(() => error === undefined),
			Option.map(action =>
				ui.button(host, {description: `${action} ${row.item.title}`, disabled: screen.busy, label: action, press})
			),
			Option.getOrUndefined
		)
	})
	if (error === undefined) return drawn
	return ui.view(host, {key: row.item.id}, [
		drawn,
		ui.notice(host, error, Boolean.match(screen.busy, {onFalse: () => press, onTrue: Function.constUndefined}))
	])
}
