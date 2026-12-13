import {Array, Effect, FileSystem, Function, Layer, Option, Path, Record, Schema, String, pipe} from 'effect'

import {McpServer} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import {designVariables, webPalettes} from '@deslop/components/styles'
import type {WebHost} from '@deslop/components/web/page'

// The page's half of the host bridge, as `app`: the theme and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as a gateway's `scope__`.
const BRIDGE = `
const app = (() => {
  let next = 1, own, named, generation = 0, input = {}
  const pending = new Map()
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
    if (data.method === 'ui/notifications/tool-input') {
      generation++
      input = data.params?.arguments ?? {}
      reset()
    }
    if (data.method === 'ui/notifications/tool-result') {
      generation++
      receive(data.params, input)
      input = {}
    }
    if (data.method === 'ui/notifications/host-context-changed') theme(data.params)
  })
  new ResizeObserver(() => post({method: 'ui/notifications/size-changed', params: {height: Math.ceil(document.documentElement.getBoundingClientRect().height)}})).observe(document.body)
  const textOf = result => (result?.content ?? []).map(part => part.text ?? '').join('')
  const started = request('ui/initialize', {appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']}, appInfo: {name: document.title, version: '1'}, protocolVersion: '2026-01-26'})
    .then(result => { theme(result?.hostContext); post({method: 'ui/notifications/initialized'}) })
  return {
    started,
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
    // The host opens a link the user tapped, since the sandboxed page cannot navigate.
    open: url => request('ui/open-link', {url}),
    tell: text => request('ui/update-model-context', {content: [{type: 'text', text}]})
  }
})()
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

export type McpFragment = typeof McpFragment.Type
export const McpFragment = Schema.Struct({html: Schema.String})

// Only app-only reads carry markup. Hydration state stays on the server.
export function renderMcp(view: (h: WebHost) => View.Input<never>) {
	const content = Html.component({message: Schema.Never, model: Schema.Null, name: 'McpView'}).make({
		init: Function.constNull,
		update: Function.constNull,
		view: h => h.div.class('mcp-view').children(view(h))
	})
	return Effect.map(HtmlServer.renderToHtml(content, {}, {static: true}), rendered => ({html: rendered.html}))
}

const dark = Record.fromEntries(designVariables(webPalettes.dark))
const palette = pipe(
	designVariables(webPalettes.light),
	Array.map(entry => `${entry[0]}:light-dark(${entry[1]},${dark[entry[0]]})`),
	Array.join(';')
)

// The sandbox uses the built web styles with the host’s fonts.
const stylesheet = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const assets = path.join(import.meta.dirname, 'client', 'assets')
	return yield* pipe(
		yield* fs.readDirectory(assets),
		Array.filter(name => Option.isSome(String.match(name, /^index-.+\.css$/u))),
		Effect.forEach(name => fs.readFileString(path.join(assets, name)), {concurrency: 1}),
		Effect.map(Array.join('\n')),
		Effect.map(String.replaceAll(/@font-face\s*\{[^}]*\}/gu, ''))
	)
})

export function layerMcpView(options: {
	name: string
	read: ToolName
	script?: string
	style?: string
	tool: ToolName
	uri: AppUri
}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const css = yield* stylesheet
			const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${options.name}</title>
<style>
${css}
:root{color-scheme:light dark;${palette};--fg:var(--color-text-primary,var(--design-ink));--muted:var(--color-text-secondary,var(--design-secondary));--bad:var(--design-error);--rule:var(--design-rule);--mono:ui-monospace,monospace}
html,body{margin:0;background:transparent;color:var(--fg);font:13px/1.45 var(--font-sans,system-ui,sans-serif);height:auto}
#out.split{display:block;color:inherit;background:transparent;height:auto;overflow:visible;color-scheme:inherit;--lyra-canvas:transparent;--lyra-ink:var(--fg);--lyra-muted:var(--muted);--lyra-border:var(--rule);--lyra-sans:var(--font-sans,system-ui,sans-serif)}
#out summary{display:flex;align-items:center;cursor:pointer}
#out summary::-webkit-details-marker{display:none}
#out summary::before{content:'▸';color:var(--muted)}
#out details[open]>summary::before{content:'▾'}
#out summary>.split-row{flex:1;min-width:0}
#problem{color:var(--bad);overflow-wrap:anywhere}
#out[aria-busy=true]:empty::before{content:'Loading…';color:var(--muted)}
${options.style ?? ''}
</style></head>
<body><div id="problem" role="alert"></div><main id="out" class="split" aria-busy="true"></main>
<script>const TOOL = '${options.tool}'
${BRIDGE}
const out = document.getElementById('out'), problemBox = document.getElementById('problem')
let original = {}, sequence = 0, writing, readable = false
function failed(message) {
  problemBox.textContent = message
  out.setAttribute('aria-busy', 'false')
}
async function refresh(args = original) {
  const request = ++sequence
  out.setAttribute('aria-busy', 'true')
  problemBox.textContent = ''
  try {
    const view = await app.call('${options.read}', args)
    if (request !== sequence) return
    if (typeof view?.html !== 'string') throw new Error('The app returned an incomplete view.')
    out.innerHTML = view.html
    out.setAttribute('aria-busy', 'false')
  } catch (error) {
    if (request === sequence) {
      out.replaceChildren()
      failed(error.message)
    }
  }
}
async function write(promise, focus) {
  writing = promise
  out.inert = true
  try {
    let failure
    try { await promise } catch (error) { failure = error.message }
    if (writing !== promise || !readable) return
    await refresh()
    if (writing === promise && failure) failed(failure)
  } finally {
    if (writing === promise) {
      writing = undefined
      out.inert = false
      if (document.activeElement === document.body) out.querySelector(focus)?.focus({preventScroll:true})
    }
  }
}
function reset() {
  sequence++
  writing = undefined
  out.inert = false
  readable = false
  out.replaceChildren()
  out.setAttribute('aria-busy', 'true')
  problemBox.textContent = ''
}
function receive(result, args) {
  reset()
  original = args
  readable = !result?.isError
  if (!readable) return failed(app.textOf(result) || 'The request failed.')
  refresh()
}
app.started.catch(error => failed(error.message))
${options.script ?? ''}
</script></body></html>`
			return McpServer.resource({
				content: Effect.succeed(document),
				mimeType: MCP_APP_MIME,
				name: options.name,
				uri: options.uri
			})
		})
	)
}
