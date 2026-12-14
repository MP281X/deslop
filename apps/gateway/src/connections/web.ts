import {String, Array, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {ServerRow} from './screen.ts'

// A server as one row, on the web and beside list_mcp_connections alike: its logo and name, and the reason it needs attention.
export function serverRow(
	h: WebHost,
	server: ServerRow,
	options: {
		readonly action?: View.Input<never>
		readonly id: string
		readonly target?: Target<never> | undefined
		readonly value?: string | undefined
	}
) {
	return Row.Root(h, {key: options.id}).children(
		Row.Content(h, {target: options.target}).children(
			LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link', tint: 'currentColor'}),
			Option.match(server.problem, {
				onNone: () => Row.Title(h, {text: server.name, wrap: true}),
				onSome: problem =>
					Row.Labels(h).children(
						Row.Title(h, {text: server.name, tone: 'error', wrap: true}),
						Row.Line(h, {wrap: true}).children(problem)
					)
			}),
			Predicate.isNotUndefined(options.value) &&
				!String.isEmpty(options.value) &&
				Row.Value(h, {text: options.value, wrap: true})
		),
		options.action
	)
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
					Row.Root(h, {code: true, key: `tool:${name}`})
						.class('gateway-line')
						.children(
							Row.Content(h)
								.class('gateway-line-content')
								.children(Row.Title(h, {text: name, wrap: true}).class('gateway-line-title gateway-line-code'))
						)
				)
			)
	]
}
