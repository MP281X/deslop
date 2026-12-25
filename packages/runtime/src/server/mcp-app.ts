import {Array, Context, Effect, FileSystem, Function, Option, Path, Schema, String, pipe} from 'effect'

import {McpApps, Tool, Toolkit} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import type {WebHost} from '@deslop/components/web/page'

// The page's half of the host bridge, as `app`: the scheme, tokens, type and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as `scope__`.
const BRIDGE = `
const app = (() => {
  let next = 1, own, named, generation = 0, reported = 0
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
    '--mono': ['--font-mono'],
    '--mcp-radius': ['--border-radius-md'],
    '--mcp-size': ['--font-text-sm-size'],
    '--mcp-leading': ['--font-text-sm-line-height']
  }
  const hostFonts = document.getElementById('host-fonts')
  // The host's theme, colours, fonts and radius replace our defaults wherever given, and fall back to tokens.css wherever omitted. A change carries only what changed.
  function follow(context) {
    const root = document.documentElement.style
    if (context?.theme === 'light' || context?.theme === 'dark') root.colorScheme = context.theme
    if (context?.styles) {
      const vars = context.styles.variables ?? {}
      for (const [token, names] of Object.entries(TOKENS)) {
        const value = names.map(name => vars[name]).find(Boolean)
        if (value) root.setProperty(token, value)
        else root.removeProperty(token)
      }
      const fonts = context.styles.css?.fonts ?? ''
      if (hostFonts && fonts !== hostFonts.textContent) hostFonts.textContent = fonts
    }
    own = context?.toolInfo?.tool?.name ?? own
    if (own) named()
  }
  function resize(force) {
    const height = Math.ceil(document.body.getBoundingClientRect().height)
    if (height > 0 && (force || height !== reported)) {
      reported = height
      post({method: 'ui/notifications/size-changed', params: {height}})
    }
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
  new ResizeObserver(() => resize(false)).observe(document.body)
  const textOf = result => (result?.content ?? []).map(part => part.text ?? '').join('')
  const started = request('ui/initialize', {appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']}, appInfo: {name: document.title, version: '1'}, protocolVersion: '2026-01-26'})
    .then(result => { follow(result?.hostContext); post({method: 'ui/notifications/initialized'}); resize(true) })
  return {
    resize,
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

export class McpFragment extends Schema.Class<McpFragment, {readonly brand: unique symbol}>('runtime/McpFragment')({
	html: Schema.String
}) {}

// A tool name as MCP allows it, safe to write into the page's script.
export type ToolName = Lowercase<string>

// The title of the page a tool's picture is drawn in, on the tool the model calls; `layerStructuredTools` serves the page beside it.
export class ViewTitle extends Context.Service<ViewTitle, string>()('@deslop/runtime/server/mcp-app/ViewTitle') {}

// The page's address follows from its tool, so nothing else has to name it.
function viewUri(tool: string) {
	return `ui://deslop/${tool}` as const
}

// A tool with its picture: the host draws its result inline from a ui:// page, through a second tool named after it that only the page calls. That one takes the structured result the model received, decoded with the tool's own success schema, which says what the picture shows, and fails as the tool does. The model is never offered it and its markup never reaches the model. A picture whose rows are private to the caller, such as Gateway's keys, names the services it reads them with.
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
	const resourceUri = viewUri(tool.name)
	return Toolkit.make(
		tool.annotate(McpApps.ToolUi, {resourceUri}).annotate(ViewTitle, options.title),
		Tool.make(`${tool.name}_view` as const, {
			dependencies: options.dependencies,
			description: `The ${tool.name} result the model received, drawn for its view.`,
			failure: tool.failureSchema,
			parameters: Schema.Struct({result: tool.successSchema}),
			success: McpFragment
		})
			.annotate(Tool.Readonly, true)
			.annotate(Tool.Strict, true)
			.annotate(McpApps.ToolUi, {resourceUri, visibility: ['app']})
	)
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

// The view inside a chat frame follows the host's type, colours and radius, and keeps the same single-line height from loading to loaded.
const MCP_STYLE = `
html,body{margin:0;padding:0;background:transparent;height:auto}
#out{display:flow-root;container:pane/inline-size;color:var(--fg);font:400 var(--mcp-size,0.8125rem)/var(--mcp-leading,1.25rem) var(--font);font-variant-numeric:tabular-nums}
#out:focus{outline:none}
#problem:empty{display:none}
#problem{display:flex;align-items:center;min-height:var(--mcp-line,32px);color:var(--error-text);font:400 0.75rem/1rem var(--mcp-font,system-ui,-apple-system,sans-serif);overflow-wrap:anywhere}
#out[aria-busy=true]:empty{display:flex;align-items:center;min-height:var(--mcp-line,32px);color:var(--faint)}
#out[aria-busy=true]:empty::before{content:'Loading…'}
@media (pointer:coarse){:root{--mcp-line:44px}}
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

// The page draws the tool's result as it arrives: its `<tool>_view` draws the page's own region on the server and it comes back as markup. A link inside it opens through the host.
const INLINE_RESULT = `
function reset() {
  out.replaceChildren()
  problemBox.textContent = ''
  out.setAttribute('aria-busy', 'true')
  app.resize(false)
}
async function receive(result) {
  reset()
  if (result?.isError) return failed(app.textOf(result) || 'The request failed.')
  try {
    const data = result?.structuredContent ?? JSON.parse(app.textOf(result))
    out.innerHTML = await render(data)
    out.setAttribute('aria-busy', 'false')
    app.resize(false)
  } catch (error) {
    // A view call that failed says why; a result that will not parse or draw says the same fixed line, never a script's own error.
    failed(error instanceof SyntaxError || error instanceof TypeError || !error?.message ? 'The tool returned an incomplete result.' : error.message)
  }
}
out.addEventListener('toggle', () => app.resize(false), true)
out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (!link || !/^https?:/.test(link.href)) return
  event.preventDefault()
  app.open(link.href).catch(error => failed(error.message))
})
`

// The page a viewed tool's picture is drawn in. It has no script or stylesheet of its own: its `<tool>_view` answers with `renderMcp` markup built from the web primitives.
export function viewPage(tool: string, title: string, styles: string) {
	const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>
${styles}
${MCP_STYLE}
</style><style id="host-fonts"></style></head>
<body><div id="problem" role="alert"></div><main id="out" class="ui-mcp" aria-busy="true" tabindex="-1"></main>
<script>const TOOL = '${tool}'
${BRIDGE}
const out = document.getElementById('out'), problemBox = document.getElementById('problem')
function failed(message) {
  problemBox.textContent = message
  out.setAttribute('aria-busy', 'false')
  app.resize(false)
}
${INLINE_RESULT}
app.started.catch(error => failed(error.message))
async function render(result) {
  const view = await app.latest(app.call(TOOL + '_view', {result}))
  return view.html
}
</script></body></html>`
	return McpApps.resource({
		content: Effect.succeed(document),
		meta: {csp: {resourceDomains: []}, prefersBorder: false},
		name: title,
		uri: viewUri(tool)
	})
}
