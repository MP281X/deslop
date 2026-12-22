import {Array, Effect, FileSystem, Function, Layer, Option, Path, Schema, String, pipe} from 'effect'
import type {Context} from 'effect'

import {McpSchema, McpServer, Tool} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import sansLatinExt from '@deslop/components/web/fonts/geist-latin-ext-wght-normal.woff2'
import sansLatin from '@deslop/components/web/fonts/geist-latin-wght-normal.woff2'
import monoLatinExt from '@deslop/components/web/fonts/geist-mono-latin-ext-wght-normal.woff2'
import monoLatin from '@deslop/components/web/fonts/geist-mono-latin-wght-normal.woff2'
import type {WebHost} from '@deslop/components/web/page'

// The page's half of the host bridge, as `app`: the scheme, surface and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as `scope__`.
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
  // The host's theme is the scheme every Signal token resolves in, and its surface is the panel the primitives paint, so the view reads as part of the reply. Ink, fills and state hues stay Signal's, and the frame's own width is the pane every primitive measures. A change carries only what changed.
  function follow(context) {
    const root = document.documentElement.style
    if (context?.theme === 'light' || context?.theme === 'dark') root.colorScheme = context.theme
    if (context?.styles) {
      const surface = context.styles.variables?.['--color-background-primary']
      if (surface) root.setProperty('--panel', surface)
      else root.removeProperty('--panel')
    }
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
      receive(data.params)
    }
    if (data.method === 'ui/notifications/host-context-changed') follow(data.params)
  })
  // A picture that does not load leaves its own quiet box, never the browser's broken mark.
  const NO_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
  addEventListener('error', ({target}) => {
    if (target instanceof HTMLImageElement && target.src !== NO_PICTURE) target.src = NO_PICTURE
  }, true)
  new ResizeObserver(() => post({method: 'ui/notifications/size-changed', params: {height: Math.ceil(document.documentElement.getBoundingClientRect().height)}})).observe(document.body)
  const textOf = result => (result?.content ?? []).map(part => part.text ?? '').join('')
  const started = request('ui/initialize', {appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']}, appInfo: {name: document.title, version: '1'}, protocolVersion: '2026-01-26'})
    .then(result => { follow(result?.hostContext); post({method: 'ui/notifications/initialized'}) })
  return {
    started,
    textOf,
    // The arguments the opening tool was called with, to ask it again.
    get input() { return input },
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

// The app-only tool a server-drawn view draws its first answer with, named after the model's tool: it takes the structured result the model received, decoded with that tool's own success schema, so the view shows exactly that answer, and fails as that tool does. A view whose page rows are private to the caller, such as Gateway's people, names the services it reads them with; those rows reach only the view, never the model.
export function resultView<
	const Name extends ToolName,
	Success extends Schema.Top,
	Failure extends Schema.Top,
	const Dependencies extends Context.Key<unknown, unknown>[] = []
>(
	tool: {readonly failureSchema: Failure; readonly name: Name; readonly successSchema: Success},
	uri: AppUri,
	options: {readonly dependencies?: Dependencies} = {}
) {
	return Tool.make(`${tool.name}_view` as const, {
		dependencies: options.dependencies,
		description: `The ${tool.name} result the model received, drawn for its view.`,
		failure: tool.failureSchema,
		parameters: Schema.Struct({result: tool.successSchema}),
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(uri))
}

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

// The view inside T3 Code's frame draws with the web's own tokens and primitives; the host's theme sets the scheme and its surface the panel. A reply is about 728 px wide on a desktop and 360 px on a phone, and every primitive adapts to the frame's width as it does to a column's.
const MCP_STYLE = `
html,body{margin:0;background:transparent;height:auto}
#out{display:block;container:pane/inline-size;color:var(--fg);font:400 13px/20px var(--font);font-variant-numeric:tabular-nums}
#out:focus{outline:none}
#problem{color:var(--error);font:400 12px/16px var(--font);overflow-wrap:anywhere}
#out[aria-busy=true]:empty::before{content:'Loading…';color:var(--faint)}
`

// The built web styles, for a page the app draws on the server.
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
		Effect.map(Array.join('\n'))
	)
})

// The page draws the tool's result as it arrives: its `<tool>_view` draws the page's own region on the server and it comes back as markup. A link inside it opens through the host, and a tool button calls its tool and draws the fresh answer.
const INLINE_RESULT = `
function reset() {
  out.replaceChildren()
  problemBox.textContent = ''
  out.setAttribute('aria-busy', 'true')
}
async function receive(result) {
  reset()
  if (result?.isError) return failed(app.textOf(result) || 'The request failed.')
  try {
    const data = result?.structuredContent ?? JSON.parse(app.textOf(result))
    out.innerHTML = await render(data)
    out.setAttribute('aria-busy', 'false')
  } catch (error) {
    // A view call that failed says why; a result that will not parse or draw says the same fixed line, never a script's own error.
    failed(error instanceof SyntaxError || error instanceof TypeError || !error?.message ? 'The tool returned an incomplete result.' : error.message)
  }
}
// A tool button calls its tool, then the view draws the opening tool's fresh answer in place and clears an earlier failure, both only for the latest click; a failure says why and leaves the view as it was.
let clicks = 0
out.addEventListener('click', async event => {
  const button = event.target.closest('button[data-tool]')
  if (!button) return
  const click = ++clicks
  button.disabled = true
  try {
    await app.call(button.dataset.tool, JSON.parse(button.dataset.arguments ?? '{}'))
    const html = await render(await app.latest(app.call(TOOL, app.input)))
    if (click !== clicks) return
    problemBox.textContent = ''
    out.innerHTML = html
  } catch (error) {
    if (click === clicks) failed(error?.message || 'The request failed.')
  } finally {
    button.disabled = false
  }
})
out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (!link || !/^https?:/.test(link.href)) return
  event.preventDefault()
  app.open(link.href).catch(error => failed(error.message))
})
`

// A view draws the model's result through the tool's `resultView`, which returns `renderMcp` markup built from the web primitives; it has no script or stylesheet of its own.
export type McpViewOptions = {
	name: string
	// Origins the view loads pictures from, such as a series' cover host; the host's sandbox blocks any other.
	resourceDomains?: readonly string[]
	tool: ToolName
	uri: AppUri
}

export function layerMcpView(options: McpViewOptions) {
	return Layer.unwrap(
		Effect.gen(function* () {
			// The sandbox loads fonts only from data: URLs, so Geist for words and Geist Mono for figures travel inside the page and every face it cannot reach is dropped.
			const css = pipe(
				yield* stylesheet,
				String.replaceAll(/url\([^)]*geist-latin-wght-normal[^)]*\)/gu, `url(${sansLatin})`),
				String.replaceAll(/url\([^)]*geist-latin-ext-wght-normal[^)]*\)/gu, `url(${sansLatinExt})`),
				String.replaceAll(/url\([^)]*geist-mono-latin-wght-normal[^)]*\)/gu, `url(${monoLatin})`),
				String.replaceAll(/url\([^)]*geist-mono-latin-ext-wght-normal[^)]*\)/gu, `url(${monoLatinExt})`),
				String.replaceAll(/@font-face\s*\{(?:(?!url\(data:)[^}])*\}/gu, '')
			)
			const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${options.name}</title>
<style>
${css}
${MCP_STYLE}
</style></head>
<body><div id="problem" role="alert"></div><main id="out" class="ui-mcp" aria-busy="true" tabindex="-1"></main>
<script>const TOOL = '${options.tool}'
${BRIDGE}
const out = document.getElementById('out'), problemBox = document.getElementById('problem')
function failed(message) {
  problemBox.textContent = message
  out.setAttribute('aria-busy', 'false')
}
${INLINE_RESULT}
app.started.catch(error => failed(error.message))
async function render(result) {
  const view = await app.latest(app.call(TOOL + '_view', {result}))
  return view.html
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
