import {Array, Effect, FileSystem, Function, Layer, Option, Path, Predicate, Schema, String, pipe} from 'effect'

import {McpSchema, McpServer} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import type {WebHost} from '@deslop/components/web/page'

// The page's half of the host bridge, as `app`: the theme and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as `scope__`.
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
    open: url => request('ui/open-link', {url})
  }
})()
`

// An MCP App: a tool's result the host draws inline from a ui:// page, which reads its detail through app-only tools that never enter the model's context.
export type AppUri = `ui://${string}`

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

export class McpFragment extends Schema.Class<McpFragment, {readonly brand: unique symbol}>('runtime/McpFragment')({
	html: Schema.String
}) {}

// Only app-only reads carry markup. Hydration state stays on the server.
export function renderMcp(view: (h: WebHost) => View.Input<never>) {
	const content = Html.component({message: Schema.Never, model: Schema.Null, name: 'McpView'}).make({
		init: Function.constNull,
		update: Function.constNull,
		view: h => h.div.class('ui-mcp').children(view(h))
	})
	return Effect.map(HtmlServer.renderToHtml(content, {}, {static: true}), rendered =>
		McpFragment.make({html: rendered.html})
	)
}

// The view inside T3 Code's frame draws with the web's own tokens and primitives; the host's theme sets the scheme. A reply is about 728 px wide on a desktop and 360 px on a phone, and every primitive adapts to the frame's width as it does to a column's.
const MCP_STYLE = `
html,body{margin:0;background:transparent;height:auto}
#out{display:block;container:pane/inline-size;color:var(--fg);font:400 13px/20px var(--font);font-variant-numeric:tabular-nums}
#problem{color:var(--error);font:400 12px/16px var(--font);overflow-wrap:anywhere}
#out[aria-busy=true]:empty::before{content:'Loading…';color:var(--faint)}
`

// The built web styles without their fonts, for a page the app draws on the server: the sandbox uses the host’s fonts.
export const stylesheet = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const assets = path.join(import.meta.dirname, 'client', 'assets')
	// A service with no client ships only the styles imported by its MCP views.
	const files = (yield* fs.exists(assets))
		? pipe(
				yield* fs.readDirectory(assets),
				Array.filter(name => Option.isSome(String.match(name, /^index-.+\.css$/u))),
				Array.map(name => path.join(assets, name))
			)
		: [path.join(import.meta.dirname, 'style.css')]
	return yield* pipe(
		files,
		Effect.forEach(name => fs.readFileString(name), {concurrency: 1}),
		Effect.map(Array.join('\n')),
		Effect.map(String.replaceAll(/@font-face\s*\{[^}]*\}/gu, ''))
	)
})

// The page draws the tool's result as it arrives: a view built from the web primitives on the server comes back as markup, and a link or a `data-call` control inside it reaches the host.
const INLINE_RESULT = `
function reset() {
  out.replaceChildren()
  problemBox.textContent = ''
  out.setAttribute('aria-busy', 'true')
}
async function receive(result, args) {
  reset()
  if (result?.isError) return failed(app.textOf(result) || 'The request failed.')
  try {
    const data = result?.structuredContent ?? JSON.parse(app.textOf(result))
    const view = await render(data, args)
    if (typeof view === 'string') out.innerHTML = view
    else out.replaceChildren(view)
    out.setAttribute('aria-busy', 'false')
  } catch (error) {
    failed(error?.message || 'The tool returned an incomplete result.')
  }
}
out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (link && /^https?:/.test(link.href)) {
    event.preventDefault()
    app.open(link.href)
    return
  }
  const control = event.target.closest('[data-call]')
  if (!control) return
  event.preventDefault()
  control.disabled = true
  app.latest(app.call(control.dataset.call, JSON.parse(control.dataset.args || '{}')))
    .then(view => { if (typeof view?.html === 'string') out.innerHTML = view.html }, error => failed(error.message))
    .finally(() => { control.disabled = false })
})
`

// A view draws either through `fragment`, an app-only tool returning `renderMcp` markup that the page asks for with the same arguments the model's tool ran with, or through its own `script`.
export type McpViewOptions = {
	fragment?: ToolName
	name: string
	// Origins the view loads pictures from, such as a series' cover host; the host's sandbox blocks any other.
	resourceDomains?: readonly string[]
	script?: string
	style?: string
	tool: ToolName
	uri: AppUri
}

export function layerMcpView(options: McpViewOptions) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const css = yield* stylesheet
			const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${options.name}</title>
<style>
${css}
${MCP_STYLE}
${options.style ?? ''}
</style></head>
<body><div id="problem" role="alert"></div><main id="out" class="ui-mcp" aria-busy="true"></main>
<script>const TOOL = '${options.tool}'
${BRIDGE}
const out = document.getElementById('out'), problemBox = document.getElementById('problem')
function failed(message) {
  problemBox.textContent = message
  out.setAttribute('aria-busy', 'false')
}
${INLINE_RESULT}
app.started.catch(error => failed(error.message))
${
	Predicate.isUndefined(options.fragment)
		? (options.script ?? '')
		: `async function render(data, args) {
  const view = await app.latest(app.call('${options.fragment}', args))
  return view.html
}`
}
</script></body></html>`
			return McpServer.resource({
				content: Effect.succeed(
					McpSchema.ReadResourceResult.make({
						contents: [
							McpSchema.TextResourceContents.make({
								_meta: {ui: {csp: {resourceDomains: options.resourceDomains ?? []}}},
								mimeType: 'text/html;profile=mcp-app',
								text: document,
								uri: options.uri
							})
						]
					})
				),
				mimeType: 'text/html;profile=mcp-app',
				name: options.name,
				uri: options.uri
			})
		})
	)
}
