import {Array, Function, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {ServerRow} from './screen.ts'

import {problemLabel} from '#figure/web.ts'
import {GATEWAY_PAGE_ID} from '#gateway/pages.ts'

// A server's instructions open under its row and close again, each a fresh read of the list; the button waits while it reads.
const SCRIPT = `
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-instructions]')
  if (!button || button.disabled) return
  const id = button.dataset.instructions
  button.disabled = true
  await refresh(button.getAttribute('aria-expanded') === 'true' ? undefined : {open: button.dataset.instructions})
  if (document.activeElement === document.body) out.querySelector('[data-instructions="' + CSS.escape(id) + '"]')?.focus({preventScroll:true})
})
`

export const CONNECTIONS: AppUri = `ui://${GATEWAY_PAGE_ID}/connections`

// What the page shows: the servers as the web app rows them, with the instructions of the one open.
export type ConnectionsView = {
	readonly servers: readonly {readonly instructions: Option.Option<string>; readonly row: ServerRow}[]
	// Only one server was asked for, so its instructions are already open and nothing toggles.
	readonly single: boolean
}

export function connectionsView(h: WebHost, view: ConnectionsView) {
	return list(h, {
		key: 'connections',
		rows: Array.isReadonlyArrayEmpty(view.servers)
			? h.p.style(caption).children('No servers')
			: section(
					h,
					'servers',
					'',
					Array.flatMap(view.servers, server => {
						const expanded = Option.isSome(server.instructions) ? 'true' : 'false'
						const content = [
							Row.Title(h, {text: server.row.name}),
							Option.getOrUndefined(
								Option.map(server.row.problem, text =>
									problemLabel(h, text, Option.getOrElse(server.row.tone, Function.constant('secondary' as const)))
								)
							)
						]
						return [
							Row.Root(h, {key: server.row.id}).children(
								view.single
									? Row.Content(h).children(content)
									: h.button
											.class('design-row-content gateway-connection')
											.attrs({
												'aria-expanded': expanded,
												'data-instructions': server.row.id,
												title: `Instructions for ${server.row.name}`,
												type: 'button'
											})
											.children(content)
							),
							...Option.toArray(
								Option.map(server.instructions, text =>
									Row.Root(h, {key: `instructions:${server.row.id}`})
										.attr('data-instructions-text', '')
										.children(Row.Content(h).children(Row.Title(h, {text, wrap: true})))
								)
							)
						]
					})
				)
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
