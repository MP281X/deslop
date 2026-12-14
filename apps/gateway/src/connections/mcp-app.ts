import {Array, Filter, Option} from 'effect'

import {countOf} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {splitCaption} from '@deslop/components/web/styles/split'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {ServerRow} from './screen.ts'
import {serverRow} from './web.ts'

import {GATEWAY_PAGE_ID} from '#gateway/pages.ts'

// A server's instructions open under its row and close again, each a fresh read of the list; the button waits while it reads.
const SCRIPT = `
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-instructions]')
  if (!button || button.disabled) return
  button.disabled = true
  await refresh(button.getAttribute('aria-expanded') === 'true' ? undefined : {open: button.dataset.instructions})
  button.disabled = false
})
`

export const CONNECTIONS: AppUri = `ui://${GATEWAY_PAGE_ID}/connections`

// What the page shows: the servers as the web app rows them, with the instructions of the one open.
export type ConnectionsView = {
	readonly servers: readonly {readonly instructions: Option.Option<string>; readonly row: ServerRow}[]
	// Only one server was asked for, so its instructions are already open and nothing toggles.
	readonly single: boolean
}

function rowsOf(h: WebHost, view: ConnectionsView, servers: ConnectionsView['servers']) {
	return Array.flatMap(servers, server => {
		const expanded = Option.isSome(server.instructions) ? 'true' : 'false'
		const tools = countOf(server.row.names.length, 'tool', 'tools')
		return [
			serverRow(h, server.row, {
				action:
					!view.single &&
					Row.Action(h).attrs({'aria-expanded': expanded, 'data-instructions': server.row.id}).children('Instructions'),
				id: server.row.id,
				value: Option.isNone(server.row.problem) ? tools : undefined
			}),
			// A server's instructions come from that server, so they are drawn as text only.
			...Option.toArray(
				Option.map(server.instructions, text =>
					Row.Root(h, {key: `instructions:${server.row.id}`})
						.attr('data-instructions-text', '')
						.children(Row.Content(h).children(Row.Title(h, {text, wrap: true})))
				)
			)
		]
	})
}

// The servers as the Gateway lists them: those needing him first, each with why, then the rest with their tool counts.
export function connectionsView(h: WebHost, view: ConnectionsView) {
	const [calm, needs] = Array.partition(
		view.servers,
		Filter.fromPredicate(server => Option.isNone(server.row.problem))
	)
	return list(h, {
		key: 'connections',
		rows: Array.isReadonlyArrayEmpty(view.servers)
			? h.p.class('split-caption').style(splitCaption).children('No servers')
			: [
					Array.isReadonlyArrayNonEmpty(needs) && section(h, 'answer', '', rowsOf(h, view, needs)),
					Array.isReadonlyArrayNonEmpty(calm) && section(h, 'servers', 'Servers', rowsOf(h, view, calm))
				]
	})
}

// The page T3 shows beside list_mcp_connections: the Gateway's own server rows, servers with a problem first, and each one's instructions on tap.
export const connectionsResource = layerMcpView({
	name: 'MCP connections',
	read: 'mcp_connection_rows',
	script: SCRIPT,
	tool: 'list_mcp_connections',
	uri: CONNECTIONS
})
