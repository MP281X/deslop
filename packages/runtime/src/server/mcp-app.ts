import {Array, Context, Effect, FileSystem, Function, Option, Path, Schema, String, pipe} from 'effect'

import {McpApps, Tool, Toolkit} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import type {WebHost} from '@deslop/components/web/page'

// The page's half of the host bridge: the scheme, tokens, type and height follow the host. It asks the host for nothing but its look, so a card draws the same in a thread that has stopped.
const BRIDGE = `
const post = message => parent.postMessage({jsonrpc: '2.0', ...message}, '*')
const TOKENS = {
  '--panel': ['--color-background-primary'],
  '--raised': ['--color-background-secondary'],
  '--ink': ['--color-text-primary'],
  '--fg': ['--color-text-primary'],
  '--muted': ['--color-text-secondary'],
  '--faint': ['--color-text-tertiary', '--color-text-secondary'],
  '--error-text': ['--color-text-danger'],
  '--error': ['--color-border-danger', '--color-text-danger'],
  '--warning-text': ['--color-text-warning'],
  '--warning': ['--color-text-warning'],
  '--healthy': ['--color-text-success'],
  '--line': ['--color-border-primary'],
  '--frame': ['--color-border-secondary', '--color-border-primary'],
  '--mcp-font': ['--font-sans'],
  '--mcp-mono': ['--font-mono'],
  '--mcp-radius': ['--border-radius-md']
}
// The host's theme, colours, fonts and radius replace our defaults wherever given, and fall back to tokens.css wherever omitted. A change carries only what changed.
function follow(context) {
  const root = document.documentElement.style
  if (context?.theme === 'light' || context?.theme === 'dark') root.colorScheme = context.theme
  if (!context?.styles) return
  const vars = context.styles.variables ?? {}
  for (const [token, names] of Object.entries(TOKENS)) {
    const value = names.map(name => vars[name]).find(Boolean)
    if (value) root.setProperty(token, value)
    else root.removeProperty(token)
  }
}
let reported = 0
function resize() {
  const height = Math.ceil(document.body.getBoundingClientRect().height)
  if (height === 0 || height === reported) return
  reported = height
  post({method: 'ui/notifications/size-changed', params: {height}})
}
addEventListener('message', event => {
  const data = event.data
  if (event.source !== parent || data?.jsonrpc !== '2.0') return
  if (data.id === 'start') {
    follow(data.result?.hostContext)
    post({method: 'ui/notifications/initialized'})
    new ResizeObserver(resize).observe(document.body)
  }
  if (data.method === 'ui/notifications/tool-result') draw(data.params)
  if (data.method === 'ui/notifications/host-context-changed') follow(data.params)
  // The host keeps the page until this is answered.
  if (data.method === 'ui/resource-teardown') post({id: data.id, result: {}})
})
// A picture that does not load leaves its own quiet box, never the browser's broken mark.
const NO_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
addEventListener('error', ({target}) => {
  if (target instanceof HTMLImageElement && target.src !== NO_PICTURE) target.src = NO_PICTURE
}, true)
`

// Where a tool's result carries its drawn picture: `_meta` reaches the host's page and never the model.
export const VIEW_META = 'deslop/view'

export class McpFragment extends Schema.Class<McpFragment, {readonly brand: unique symbol}>('runtime/McpFragment')({
	html: Schema.String
}) {}

// A tool name as MCP allows it, safe to write into the page's script.
export type ToolName = Lowercase<string>

// The title of the page a tool's picture is drawn in, on the tool the model calls; `layerStructuredTools` serves the page beside it.
export class ViewTitle extends Context.Service<ViewTitle, string>()('@deslop/runtime/server/mcp-app/ViewTitle') {}

// On a `<tool>_view`, the tool whose picture it draws.
export class ViewOf extends Context.Service<ViewOf, string>()('@deslop/runtime/server/mcp-app/ViewOf') {}

// The page's address follows from its tool, so nothing else has to name it.
function viewUri(tool: string) {
	return `ui://deslop/${tool}` as const
}

// A tool with its picture, drawn by a second handler named after it, which no client can call: the server runs it on the structured result the model received, decoded with the tool's own success schema, and sends what it drew beside that result. So a card needs nothing from us once it is in the chat, and keeps showing what the model saw. A picture whose rows are private to the caller, such as Gateway's keys, names the services it reads them with.
export function viewed<
	const Name extends ToolName,
	Success extends Schema.Top,
	Failure extends Schema.Top,
	Parameters extends Schema.Top,
	FailureMode extends Tool.FailureMode,
	Requirements,
	const Dependencies extends Context.Key<unknown, unknown>[] = []
>(
	tool: Tool.Tool<
		Name,
		{
			readonly failure: Failure
			readonly failureMode: FailureMode
			readonly parameters: Parameters
			readonly success: Success
		},
		Requirements
	>,
	options: {readonly dependencies?: Dependencies; readonly title: string}
) {
	return Toolkit.make(
		tool.annotate(McpApps.ToolUi, {resourceUri: viewUri(tool.name)}).annotate(ViewTitle, options.title),
		Tool.make(`${tool.name}_view` as const, {
			dependencies: options.dependencies,
			failure: tool.failureSchema,
			parameters: Schema.Struct({result: tool.successSchema}),
			success: McpFragment
		}).annotate(ViewOf, tool.name)
	)
}

// Hydration state stays on the server.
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

// The view inside a chat frame follows the host's type, colours and radius, and keeps the same single-line height from loading to loaded.
const MCP_STYLE = `
html,body{margin:0;padding:0;background:transparent;height:auto}
#out{display:flow-root;container:pane/inline-size;color:var(--fg);font:400 0.8125rem/1.25rem var(--font);font-variant-numeric:tabular-nums}
.ui-mcp-told{margin:0;display:flex;align-items:center;min-height:var(--mcp-line);color:var(--muted);overflow-wrap:anywhere}
#out[aria-busy=true]:empty{display:flex;align-items:center;min-height:var(--mcp-line);color:var(--faint)}
#out[aria-busy=true]:empty::before{content:'Loading…'}
`

// The built web styles as every view's page carries them. The sandbox uses the host's own fonts and never reaches relative font files, so @font-face rules are dropped.
export const viewStyles = Effect.gen(function* () {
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

// Draws the picture that came with the result. A failed call says why in one line, and so does a result the host no longer keeps: it drops the results of a compacted chat and leaves the card. A link opens through the host, which asks first.
const DRAW = `
const out = document.getElementById('out')
function tell(text) {
  out.replaceChildren(Object.assign(document.createElement('p'), {className: 'ui-mcp-told', textContent: document.title + ': ' + text}))
  out.setAttribute('aria-busy', 'false')
}
const gone = setTimeout(() => tell('this result is no longer kept'), 8000)
function draw(result) {
  clearTimeout(gone)
  const picture = result._meta?.['${VIEW_META}']
  // Every tool answers an object, so a result without one is a failure, which some hosts pass on as bare text.
  if (!picture) return tell(result.structuredContent ? 'the picture could not be drawn' : result.content.map(part => part.text ?? '').join(' ') || 'the call failed')
  out.innerHTML = picture
  out.setAttribute('aria-busy', 'false')
}
out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (!link) return
  event.preventDefault()
  post({id: 'open', method: 'ui/open-link', params: {url: link.href}})
})
`

// The page a viewed tool's picture is drawn in. It has no script or stylesheet of its own.
export function viewPage(tool: string, title: string, styles: string) {
	const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>
${styles}
${MCP_STYLE}
</style></head>
<body class="ui-mcp"><main id="out" aria-busy="true"></main>
<script>${BRIDGE}${DRAW}
post({id: 'start', method: 'ui/initialize', params: {appCapabilities: {}, appInfo: {name: document.title, version: '1'}, protocolVersion: '2026-01-26'}})
</script></body></html>`
	return McpApps.resource({
		content: Effect.succeed(document),
		meta: {csp: {resourceDomains: []}, prefersBorder: false},
		name: title,
		uri: viewUri(tool)
	})
}
