import {Array, Function, Option} from 'effect'

import {Figure, countFormat} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import {serverState} from './screen.ts'
import type {ServerRow} from './screen.ts'

import {gatewayRow} from '#figure/web.ts'
import type {RowControlsOptions} from '#figure/web.ts'

// A server's logo: our own app's icon, the service's own, or a link where it has none; on its row a connected server's carries the green dot.
export function serverMark(h: WebHost, server: ServerRow, options: {readonly dot?: boolean} = {}) {
	return LogoTile(h, {
		...Option.getOrUndefined(server.mark),
		...(options.dot === true && {state: 'healthy' as const}),
		symbol: 'link'
	})
}

// The same row on the web and in a reply. The main target opens a detail or discloses instructions.
export function serverRow(
	h: WebHost,
	server: ServerRow,
	options: RowControlsOptions & {readonly calls: Option.Option<number>; readonly most: number}
) {
	const state = serverState(server)
	return gatewayRow(h, {
		...options,
		amount: {
			figure: Figure.make({
				prefix: '',
				slot: 'none',
				unit: '',
				value: Option.match(options.calls, {onNone: Function.constant('—'), onSome: calls => countFormat.format(calls)})
			}),
			fraction: Option.getOrElse(options.calls, Function.constant(0)) / options.most
		},
		mark: serverMark(h, server, {dot: state.state === 'healthy'}),
		name: server.name,
		state
	})
}

// A server's page under its chart: each tool it lists, by the name its discovery gave.
export function serverDetail(h: WebHost, names: readonly string[]) {
	return [
		Array.isReadonlyArrayNonEmpty(names) &&
			section(
				h,
				'tools',
				'Tools',
				Array.map(names, name =>
					Row.Root(h, {code: true, key: `tool:${name}`}).children(
						Row.Content(h).children(LogoTile(h, {symbol: 'terminal'}), Row.Title(h, {text: name}))
					)
				),
				{count: names.length}
			)
	]
}
