import type {Record} from 'effect'
import {Array, Function, Number, Option, Struct, pipe} from 'effect'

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
import {serverRow} from './web.ts'

import {GATEWAY_PAGE_ID} from '#gateway/pages.ts'
import {connectPath} from '#grants/contract.ts'

// Read the current instructions only when their row opens. Authorization runs in the browser.
const SCRIPT = `
out.addEventListener('click', async event => {
  const button = event.target.closest('button')
  if (!button || button.disabled) return
  const {connect, instructions} = button.dataset
  if (connect) {
    button.disabled = true
    try {
      const result = await app.open(connect)
      if (result?.isError) failed('Could not open Gateway.')
    } catch (error) {
      if (button.isConnected) failed(error.message)
    } finally {
      button.disabled = false
    }
  } else if (instructions) {
    const expanded = button.getAttribute('aria-expanded') === 'true'
    await refresh(expanded ? original : {...original, open: instructions})
    if (document.activeElement === document.body) out.querySelector('[data-instructions="' + instructions + '"]')?.focus({preventScroll:true})
  }
})
`

export const CONNECTIONS: AppUri = `ui://${GATEWAY_PAGE_ID}/connections`

// What the page shows: the servers as the web app rows them with their calls over the last day, and the one server asked for with its instructions.
export type ConnectionsView = {
	readonly origin: Option.Option<string>
	readonly servers: readonly {
		// None where the caller may not read usage.
		readonly calls: Option.Option<number>
		readonly instructions: Option.Option<string>
		readonly row: ServerRow
	}[]
	readonly single: boolean
}

// The view of the servers listed: each with its calls where they were read, and the one asked for with its instructions.
export function connectionsOf(
	servers: readonly ConnectionState[],
	calls: Option.Option<Record<ServerId, number>>,
	options: {
		readonly open: Option.Option<ServerId>
		readonly origin: Option.Option<string>
		readonly server: Option.Option<ServerId>
	}
): ConnectionsView {
	const instructions = pipe(
		Option.orElse(options.server, () => options.open),
		Option.flatMap(id => Array.findFirst(servers, server => server.id === id)),
		Option.map(server => ({
			id: server.id,
			text: Option.getOrElse(server.instructions, Function.constant('No instructions'))
		}))
	)
	return {
		origin: options.origin,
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
		),
		single: Option.isSome(options.server)
	}
}

// A named server opens directly. A list lets the reader choose whose instructions to read.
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
							serverRow(h, server.row, {
								action: Option.getOrUndefined(
									Option.map(Option.all({label: server.row.action, origin: view.origin}), action =>
										Row.Action(h)
											.attrs({
												'aria-label': `${action.label} ${server.row.name}`,
												'data-connect': new URL(connectPath({id: server.row.id, period: '24h'}), action.origin).href
											})
											.children(action.label)
									)
								),
								calls: server.calls,
								disclosure: view.single ? undefined : {expanded: Option.isSome(server.instructions), id: server.row.id},
								key: server.row.id,
								most,
								precise: true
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
	script: SCRIPT,
	tool: 'list_mcp_connections',
	uri: CONNECTIONS
})
