import type {Record} from 'effect'
import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {Figure, countFormat, countOf} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {WatchedConnection} from './contract.ts'
import type {ConnectionState, ServerId} from './contract.ts'
import {serverRows} from './screen.ts'
import type {ServerRow} from './screen.ts'
import {serverMark, serverState} from './web.ts'

import {gatewayRow} from '#figure/web.ts'
import {GATEWAY_PAGE_ID} from '#gateway/pages.ts'

export const CONNECTIONS: AppUri = `ui://${GATEWAY_PAGE_ID}/connections`

// What the page shows: the servers as the web app rows them with their calls over the last day, and the one server asked for with its instructions.
export type ConnectionsView = {
	readonly servers: readonly {
		// None where the caller may not read usage.
		readonly calls: Option.Option<number>
		readonly instructions: Option.Option<string>
		readonly row: ServerRow
	}[]
}

// The view of the servers listed: each with its calls where they were read, and the one asked for with its instructions.
export function connectionsOf(
	servers: readonly ConnectionState[],
	calls: Option.Option<Record<ServerId, number>>,
	asked: Option.Option<ServerId>
): ConnectionsView {
	const instructions = pipe(
		asked,
		Option.flatMap(id => Array.findFirst(servers, server => server.id === id)),
		Option.map(server => ({
			id: server.id,
			text: Option.getOrElse(server.instructions, Function.constant('No instructions'))
		}))
	)
	return {
		servers: Array.map(
			serverRows(
				Array.map(servers, server => WatchedConnection.of(server)),
				{}
			),
			row => ({
				calls: Option.map(calls, found => found[row.id] ?? 0),
				instructions: Option.flatMap(instructions, found =>
					Option.liftPredicate(found.text, () => found.id === row.id)
				),
				row
			})
		)
	}
}

// The servers as the Gateway lists them: those needing him first, each in its state's colour, with its calls as a bar; folded, the calls move under the name.
export function connectionsView(h: WebHost, view: ConnectionsView) {
	const most = Array.reduce(Array.getSomes(Array.map(view.servers, Struct.get('calls'))), 1, Number.max)
	return h.div.attr('data-app', 'gateway').children(
		list(h, {
			key: 'connections',
			rows: Array.isReadonlyArrayEmpty(view.servers)
				? h.p.style(caption).children('No servers')
				: section(
						h,
						'servers',
						'Servers',
						Array.flatMap(view.servers, server => [
							gatewayRow(h, {
								amount: {
									figure: Figure.make({
										prefix: '',
										slot: 'none',
										unit: '',
										value: Option.match(server.calls, {
											onNone: Function.constant('—'),
											onSome: calls => countFormat.format(calls)
										})
									}),
									fraction: Option.getOrElse(server.calls, Function.constant(0)) / most
								},
								key: server.row.id,
								line: Option.getOrUndefined(Option.map(server.calls, calls => countOf(calls, 'call', 'calls'))),
								mark: serverMark(h, server.row),
								name: server.row.name,
								state: serverState(server.row)
							}),
							// A server's instructions come from that server, so they are drawn as text only.
							...Option.toArray(
								Option.map(server.instructions, text =>
									Row.Root(h, {key: `instructions:${server.row.id}`}).children(
										Row.Content(h).children(Row.Title(h, {text, wrap: true}))
									)
								)
							)
						]),
						{trailing: 'Calls · 24 h'}
					)
		})
	)
}

// The page T3 shows beside list_mcp_connections: the Gateway's own server rows, servers with a problem first.
export const connectionsResource = layerMcpView({
	name: 'MCP connections',
	read: 'mcp_connection_rows',
	// A row keeps one line in a phone's reply: the name over its calls, the state at the end.
	style: '#out .gateway-row-content{flex-wrap:nowrap}#out .design-row-labels>.design-row-title{flex:none}',
	tool: 'list_mcp_connections',
	uri: CONNECTIONS
})
