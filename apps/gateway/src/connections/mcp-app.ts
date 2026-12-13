import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {GATEWAY_PAGE_ID} from '#gateway/pages.ts'

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let servers = [], open = new Map(), opens = 0
const REASONS = {HttpStatus: e => 'It answered HTTP ' + e.code, Refused: () => 'The connection was refused', Timeout: () => 'It did not answer in time', Unauthorized: () => 'Authorization was refused', Unavailable: () => 'Connection unavailable', Unknown: () => 'It failed for an unknown reason'}
const reason = error => (REASONS[error?._tag] ?? REASONS.Unknown)(error)
const healthy = server => server.status === 'Connected' && !server.error
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'The Gateway could not list its servers.')
  if (!Array.isArray(result?.structuredContent?.servers)) return
  servers = result.structuredContent.servers
  // A one-server answer already carries that server's instructions.
  open = new Map(servers.filter(s => s.instructions).map(s => [s.id, '<div>' + esc(s.instructions) + '</div>']))
  draw()
})

function draw() {
  const sorted = [...servers].sort((a, b) => Number(healthy(a)) - Number(healthy(b)) || a.id.localeCompare(b.id))
  const issues = servers.filter(s => !healthy(s)).length
  out.innerHTML = '<div class="x-head"><b>' + (issues ? issues + (issues === 1 ? ' connection issue' : ' connection issues') : 'All connected') + '</b><span>' + servers.length + ' servers · ' + servers.reduce((n, s) => n + s.tools, 0) + ' tools</span></div>'
    + '<ul class="x-list">' + sorted.map(server => {
      const detail = open.get(server.id), ok = healthy(server)
      const sub = server.error ? reason(server.error) : server.status === 'Connected' ? server.tools + (server.tools === 1 ? ' tool' : ' tools') : server.status === 'Expired' ? 'Its sign-in expired; reconnect it in the Gateway' : 'Not connected; connect it in the Gateway'
      return '<li><button class="x-row" data-id="' + esc(server.id) + '" aria-expanded="' + (detail !== undefined) + '"><span class="x-dot ' + (ok ? 'x-ok' : server.status === 'Connected' ? 'x-warn' : 'x-bad') + '" aria-hidden="true"></span><span class="x-main"><span>' + esc(server.id) + '</span><small class="' + (ok ? '' : 'x-bad') + '">' + esc(sub) + '</small></span><small>' + esc(server.status) + '</small></button>'
        + (detail !== undefined ? '<div class="x-detail">' + detail + '</div>' : '') + '</li>'
    }).join('') + '</ul>'
}

// A server's own instructions open in place; they come from that server, so they are shown as text only.
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-id]')
  if (!button) return
  const id = button.dataset.id
  if (open.has(id)) { open.delete(id); return draw() }
  const loading = '<span class="x-dim" data-open="' + ++opens + '">Loading instructions…</span>'
  open.set(id, loading)
  draw()
  try {
    const found = (await app.latest(app.call('list_mcp_connections', {server: id}))).servers[0]
    if (open.get(id) !== loading) return
    open.set(id, found?.instructions ? '<div style="white-space:pre-wrap">' + esc(found.instructions) + '</div>' : '<span class="x-dim">No instructions</span>')
  } catch (error) {
    if (open.get(id) !== loading) return
    open.set(id, '<span class="x-bad">' + esc(error.message) + '</span>')
  }
  draw()
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const CONNECTIONS: AppUri = `ui://${GATEWAY_PAGE_ID}/connections`

// The page T3 shows beside list_mcp_connections: servers with a problem first, each with its reason, and its instructions on tap.
export const connectionsResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading connections…</div></div>',
		script: SCRIPT,
		style: '',
		title: 'MCP connections',
		tool: 'list_mcp_connections'
	}),
	name: 'MCP connections',
	uri: CONNECTIONS
})
