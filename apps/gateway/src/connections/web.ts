import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {row, section} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {ServerRow} from './screen.ts'

const ERROR = 'var(--design-error)'

// A server as one row, on the web and beside list_mcp_connections alike: its logo and name, and the reason it needs attention.
export function serverRow(
	h: WebHost,
	server: ServerRow,
	options: {
		readonly action?: View.Input<never>
		readonly active?: RowMark | undefined
		readonly id: string
		readonly link?: Parameters<typeof row<never>>[1]['link']
		readonly value?: string | undefined
	}
) {
	return row(h, {
		...options,
		color: Option.isSome(server.problem) ? ERROR : undefined,
		mark: LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link', tint: 'currentColor'}),
		name: server.name,
		subtitle: Option.getOrUndefined(server.problem),
		wrap: true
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
				Array.map(names, name => row(h, {id: `tool:${name}`, mono: true, name, wrap: true}))
			)
	]
}
