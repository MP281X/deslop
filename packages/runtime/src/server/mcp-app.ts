import {Effect} from 'effect'

import {McpServer} from 'effect/ai'

// The page's half of the host bridge, as `app`: the theme and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as a gateway's `scope__`.
const BRIDGE = `
const app = (() => {
  let next = 1, own, named
  const pending = new Map(), listeners = []
  // The host may name the opening tool after initialize; a sibling call waits a moment for that name.
  const naming = new Promise(resolve => { named = resolve })
  const post = message => parent.postMessage({jsonrpc: '2.0', ...message}, '*')
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++
    pending.set(id, {reject, resolve})
    post({id, method, params})
  })
  function theme(context) {
    for (const [key, value] of Object.entries(context?.styles?.variables ?? {})) document.documentElement.style.setProperty(key, value)
    if (context?.theme) document.documentElement.style.colorScheme = context.theme
    own = context?.toolInfo?.tool?.name ?? own
    if (own) named()
  }
  addEventListener('message', event => {
    if (event.source !== parent) return
    const data = event.data
    if (!data || data.jsonrpc !== '2.0') return
    if (data.id !== undefined && pending.has(data.id)) {
      const call = pending.get(data.id)
      pending.delete(data.id)
      return data.error ? call.reject(new Error(data.error.message)) : call.resolve(data.result)
    }
    if (data.method === 'ui/notifications/tool-result') for (const listen of listeners) listen(data.params)
    if (data.method === 'ui/notifications/host-context-changed') theme(data.params)
  })
  new ResizeObserver(() => post({method: 'ui/notifications/size-changed', params: {height: Math.ceil(document.documentElement.getBoundingClientRect().height)}})).observe(document.body)
  const textOf = result => (result?.content ?? []).map(part => part.text ?? '').join('')
  const started = request('ui/initialize', {appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']}, appInfo: {name: document.title, version: '1'}, protocolVersion: '2026-01-26'})
    .then(result => { theme(result?.hostContext); post({method: 'ui/notifications/initialized'}) })
  return {
    started,
    onResult: listen => listeners.push(listen),
    textOf,
    // A sibling of the tool that opened this page, by its own name; a failed result rejects with the tool's message.
    async call(name, args) {
      await started
      await Promise.race([naming, new Promise(resolve => setTimeout(resolve, 5000))])
      const prefix = own?.endsWith(TOOL) ? own.slice(0, own.length - TOOL.length) : ''
      const result = await request('tools/call', {name: prefix + name, arguments: args})
      if (result?.isError) throw new Error(textOf(result) || name + ' failed')
      return result.structuredContent
    },
    tell: text => request('ui/update-model-context', {content: [{type: 'text', text}]}),
    say: text => request('ui/message', {role: 'user', content: [{type: 'text', text}]})
  }
})()
`

// Flat canvas on the host's own colors and fonts, with 1px hairlines.
const BASE_STYLE = `
:root{color-scheme:light dark;--fg:var(--color-text-primary,CanvasText);--muted:var(--color-text-secondary,GrayText);--rule:var(--color-border-primary,color-mix(in oklch,CanvasText 14%,transparent));--bad:var(--color-border-danger,#e5484d);--mono:var(--font-mono,ui-monospace,monospace)}
html,body{margin:0;background:transparent;color:var(--fg);font:13px/1.35 var(--font-sans,system-ui,sans-serif)}
body{padding:2px 0 6px}
.note{padding-top:8px;color:var(--muted);font-size:12px}
.note.bad{color:var(--bad)}
`

// An MCP App: a tool's result the host draws inline from a ui:// page, which reads its detail through app-only tools that never enter the model's context.
export type AppUri = `ui://${string}`

const MCP_APP_MIME = 'text/html;profile=mcp-app'

// A tool name as MCP allows it, safe to write into the page's script.
export type ToolName = Lowercase<string>

// The public tool's metadata: the host shows `uri` beside its result.
export function appView(uri: AppUri) {
	return {ui: {resourceUri: uri}}
}

// A tool only the page calls: the model is never offered it, and its results never reach the model.
export function appOnly(uri: AppUri) {
	return {ui: {resourceUri: uri, visibility: ['app']}}
}

export function layerMcpApp(options: {document: string; name: string; uri: AppUri}) {
	return McpServer.resource({
		content: Effect.succeed(options.document),
		mimeType: MCP_APP_MIME,
		name: options.name,
		uri: options.uri
	})
}

// A whole page for layerMcpApp, opened by the public tool `tool`; `script` runs after `app` exists.
export function mcpAppDocument(options: {body: string; script: string; style: string; title: string; tool: ToolName}) {
	return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${options.title}</title><style>${BASE_STYLE}${options.style}</style></head><body>${options.body}<script>const TOOL = '${options.tool}'\n${BRIDGE}${options.script}</script></body></html>`
}
