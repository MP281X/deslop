import {Effect} from 'effect'

import {McpServer} from 'effect/ai'

// The page's half of the host bridge, as `app`: the theme and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as a gateway's `scope__`.
const BRIDGE = `
const app = (() => {
  let next = 1, own, named, generation = 0
  const pending = new Map(), listeners = []
  // The host may name the opening tool after initialize; a sibling call waits a moment for that name.
  const naming = new Promise(resolve => { named = resolve })
  const post = message => parent.postMessage({jsonrpc: '2.0', ...message}, '*')
  // A host that never answers fails the request after 30 s instead of leaving the page loading.
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('The host did not answer ' + method + ' in time')) }, 30000)
    pending.set(id, {reject: error => { clearTimeout(timer); reject(error) }, resolve: value => { clearTimeout(timer); resolve(value) }})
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
    if (data.method === 'ui/notifications/tool-result') {
      generation++
      for (const listen of listeners) listen(data.params)
    }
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
    // Settles only while no newer tool result has arrived, so a slow read never draws over a newer answer.
    latest(promise) {
      const at = generation
      return new Promise((resolve, reject) => promise.then(value => at === generation && resolve(value), error => at === generation && reject(error)))
    },
    esc: text => String(text ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]),
    // The host opens a link the user tapped, since the sandboxed page cannot navigate.
    open: url => request('ui/open-link', {url}),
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
.x-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding-bottom:6px}
.x-head b{font-size:14px;font-weight:600}.x-head span{color:var(--muted);font-size:12px}
.x-list{margin:0;padding:0;list-style:none;border-top:1px solid var(--rule)}
.x-list>li{border-bottom:1px solid color-mix(in oklch,var(--rule) 55%,transparent)}
.x-row{display:flex;align-items:baseline;gap:8px;width:100%;min-height:32px;padding:6px 0;border:0;background:none;color:inherit;font:inherit;text-align:left}
button.x-row{cursor:pointer}
@media(hover:hover){button.x-row:hover{background:color-mix(in oklch,var(--fg) 4%,transparent)}}
.x-row>.x-main{flex:1;min-width:0}.x-row>.x-main>*{display:block;overflow:hidden;text-overflow:ellipsis}
.x-row small,.x-dim{color:var(--muted);font-size:12px}
.x-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--muted);transform:translateY(-1px)}
.x-bad{color:var(--bad)}.x-dot.x-bad{background:var(--bad)}.x-dot.x-ok{background:oklch(0.7 0.15 150)}.x-dot.x-warn{background:oklch(0.78 0.15 80)}
.x-detail{padding:0 0 8px 16px;font-size:12px;overflow-wrap:anywhere}
.x-btn{min-height:32px;padding:0 12px;border:1px solid var(--rule);border-radius:6px;background:none;color:inherit;font:inherit;cursor:pointer}
.x-btn:disabled{opacity:.5;cursor:default}
.x-tabs{display:flex;gap:4px;padding-bottom:6px}.x-tabs .x-btn[aria-pressed=true]{background:color-mix(in oklch,var(--fg) 10%,transparent)}
:focus-visible{outline:2px solid var(--color-ring-primary,Highlight);outline-offset:1px}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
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
