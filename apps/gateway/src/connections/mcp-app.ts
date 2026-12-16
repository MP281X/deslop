import {Effect, Layer, Schema} from 'effect'

import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {gatewayUrl} from './server.ts'

import {GATEWAY_PAGE_ID} from '#gateway/pages.ts'
import {CONNECT_PATH} from '#grants/contract.ts'

export const CONNECTIONS: AppUri = `ui://${GATEWAY_PAGE_ID}/connections`

// A named result already contains its instructions. In a list fetch only the text the reader opens.
const SCRIPT = `
function render({servers}, args) {
  const list = document.createElement('div')
  if (!servers.length) list.textContent = 'No servers'
  for (const server of servers) {
    const row = document.createElement('div')
    row.className = 'connection'
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    const name = document.createElement('span')
    name.textContent = server.id
    const tools = document.createElement('span')
    tools.textContent = server.tools + (server.tools === 1 ? ' tool' : ' tools')
    const status = document.createElement('span')
    status.textContent = server.error && server.status !== 'Connected' ? server.status + ' · ' + server.error : server.error || server.status
    status.style.color = server.error === 'Checking tools…' ? 'var(--progress)' : server.error ? 'var(--error)' : server.status === 'Connected' ? 'var(--healthy)' : 'var(--warning)'
    summary.append(name, tools, status)
    const text = document.createElement('p')
    details.append(summary, text)
    if (args?.server || server.instructions !== undefined) {
      text.textContent = server.instructions || 'No instructions'
      details.open = true
    } else {
      details.ontoggle = async () => {
        if (!details.open || text.textContent) return
        text.textContent = 'Loading…'
        try {
          const result = await app.latest(app.call(TOOL, {server:server.id}))
          text.textContent = result.servers[0].instructions || 'No instructions'
        } catch (error) {
          details.open = false
          text.textContent = ''
          failed(error.message)
        }
      }
    }
    row.append(details)
    if (server.action) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'split-button'
      button.textContent = server.action
      button.setAttribute('aria-label', server.action + ' ' + server.id)
      button.onclick = async () => {
        button.disabled = true
        try {
          const result = await app.latest(app.open(connect + '?' + new URLSearchParams({id:server.id,period:'24h'})))
          if (result?.isError) failed('Could not open Gateway.')
        } catch (error) { failed(error.message) }
        finally { button.disabled = false }
      }
      row.append(button)
    }
    list.append(row)
  }
  return list
}
`

export const connectionsResource = Layer.unwrap(
	Effect.gen(function* () {
		const connect = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.String))(
			new URL(CONNECT_PATH, yield* gatewayUrl).href
		)
		return layerMcpView({
			name: 'MCP connections',
			script: `const connect = ${connect}\n${SCRIPT}`,
			style: `
.connection{display:flex;align-items:flex-start;gap:8px;padding-block:4px}
.connection details{min-width:0;flex:1}
#out .connection summary{display:grid;grid-template-columns:minmax(0,1fr) 64px minmax(0,1.5fr);gap:8px;min-height:28px;overflow-wrap:anywhere}
.connection summary span:first-child{font-weight:500}
.connection summary span:first-child::before{content:'';display:inline-block;border-block:4px solid transparent;border-inline-start:4px solid var(--ink3);margin-inline-end:8px}
.connection details[open] summary span:first-child::before{transform:rotate(90deg)}
.connection summary span:nth-child(2){color:var(--ink3);text-align:end}
.connection summary span:last-child{text-align:end}
.connection summary:hover span:first-child{text-decoration:underline}
.connection p{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;color:var(--ink2)}
@container view (width < 560px){
 #out .connection summary{grid-template-columns:1fr auto;row-gap:0}
 .connection summary span:last-child{grid-column:1 / -1;text-align:start}
}
`,
			tool: 'list_mcp_connections',
			uri: CONNECTIONS
		})
	})
)
