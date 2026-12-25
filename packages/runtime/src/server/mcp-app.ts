import {Array, Context, Effect, FileSystem, Function, Option, Path, Schema, String, pipe} from 'effect'

import {McpApps, Tool, Toolkit} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import type {WebHost} from '@deslop/components/web/page'

// The page's half of the host bridge, as `app`: the scheme, tokens, type and height follow the host, and `app.call` reaches a sibling tool under whatever prefix the host lists it, such as `scope__`.
const BRIDGE = `
const app = (() => {
  let next = 1, own, named, generation = 0, reported = 0, ready = false, displayMode = 'inline', gotResult = false, resultTimer
  const pending = new Map()
  const encoder = new TextEncoder()
  // T3 Code rejects app-to-host messages over 256 KiB; skip a doomed round-trip past 240 KiB.
  const MAX_CALL_BYTES = 240 * 1024
  // The host may name the opening tool after initialize; wait briefly so a stopped session never stalls the card.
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
    '--mcp-radius': ['--border-radius-md']
  }
  function armResultWait() {
    clearTimeout(resultTimer)
    resultTimer = setTimeout(() => { if (!gotResult && !problemBox.textContent) failed('The saved result is no longer available.') }, 8000)
  }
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
    }
    if (context?.displayMode) displayMode = context.displayMode
    own = context?.toolInfo?.tool?.name ?? own
    if (own) named()
    // Leaving fullscreen or changing container width can leave the host with a stale inline height.
    if (ready && displayMode === 'inline' && (context?.displayMode === 'inline' || context?.containerDimensions)) resize(true)
  }
  function resize(force) {
    if (!ready || displayMode !== 'inline') return
    const rect = document.body.getBoundingClientRect()
    const height = Math.ceil(rect.height)
    if (rect.width <= 0 || height <= 0) return
    if (force || height !== reported) {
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
    if (data.id !== undefined && typeof data.method === 'string') {
      if (data.method === 'ui/resource-teardown' || data.method === 'ping') return post({id: data.id, result: {}})
      return post({id: data.id, error: {code: -32601, message: 'Method not found'}})
    }
    if (data.method === 'ui/notifications/tool-input') {
      generation++
      gotResult = false
      reset()
      armResultWait()
    }
    if (data.method === 'ui/notifications/tool-result') {
      clearTimeout(resultTimer)
      gotResult = true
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
  const messageOf = raw => {
    const text = String(raw ?? '').trim()
    if (!text) return ''
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim()
    } catch {}
    return text.replace(/\\s+/g, ' ')
  }
  const started = request('ui/initialize', {appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']}, appInfo: {name: document.title, version: '1'}, protocolVersion: '2026-01-26'})
    .then(result => {
      follow(result?.hostContext)
      ready = true
      post({method: 'ui/notifications/initialized'})
      resize(true)
      if (!gotResult) armResultWait()
    })
  const PERMANENT_ERROR = /not running|cannot call|declined|too large|invalid|method not found|tool not found|unsupported|closed|unauthorized|forbidden/i
  async function invoke(name, args) {
    const params = {name, arguments: args}
    if (encoder.encode(JSON.stringify(params)).byteLength > MAX_CALL_BYTES) throw new Error('Message too large.')
    const result = await request('tools/call', params)
    if (result?.isError) throw new Error(messageOf(textOf(result)) || name + ' failed')
    if (result?.structuredContent !== undefined) return result.structuredContent
    const text = textOf(result)
    return text ? JSON.parse(text) : undefined
  }
  return {
    generation: () => generation,
    messageOf,
    resize,
    started,
    textOf,
    // A sibling of the tool that opened this page, by its own name; retries once on a transient failure such as a server restart.
    async call(name, args) {
      const at = generation
      await started
      await Promise.race([naming, new Promise(resolve => setTimeout(resolve, 150))])
      if (generation !== at) throw new Error('Superseded')
      const prefix = own?.endsWith(TOOL) ? own.slice(0, own.length - TOOL.length) : ''
      const target = prefix + name
      try {
        return await invoke(target, args)
      } catch (error) {
        if (generation !== at || PERMANENT_ERROR.test(error?.message ?? '')) throw error
        await new Promise(resolve => setTimeout(resolve, 500))
        if (generation !== at) throw new Error('Superseded')
        return await invoke(target, args)
      }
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
#out{display:flow-root;container:pane/inline-size;color:var(--fg);font:400 0.8125rem/1.25rem var(--font);font-variant-numeric:tabular-nums}
#out:focus{outline:none}
#problem:empty{display:none}
#problem{display:flex;align-items:center;min-height:var(--mcp-line);color:var(--error-text);font:400 0.75rem/1rem var(--font);overflow-wrap:anywhere}
#out[aria-busy=true]:empty{display:flex;align-items:center;min-height:var(--mcp-line);color:var(--faint)}
#out[aria-busy=true]:empty::before{content:'Loading…'}
.ui-mcp-empty{margin:0;display:flex;align-items:center;min-height:var(--mcp-line);color:var(--muted)}
.ui-mcp-fallback a{color:inherit;text-decoration:none}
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

// The page draws the tool's result as it arrives: its `<tool>_view` draws the page's own region on the server, and if the host or server cannot answer (stopped thread, restart, schema change, size limit), the stored result draws locally instead of failing.
const INLINE_RESULT = `
function reset() {
  out.replaceChildren()
  problemBox.textContent = ''
  out.setAttribute('aria-busy', 'true')
  app.resize(false)
}
function el(tag, name, text) {
  const node = document.createElement(tag)
  if (name) node.className = name
  if (text !== undefined && text !== '') node.textContent = String(text)
  return node
}
function itemTone(item) {
  if (item.health === 'broken' || (item.status === 'failed' && !item.retryAt) || item.failure || item.state === 'Refused' || item.state === 'failed' || item.state === 'dead') return 'error'
  if (item.health === 'odd' || (item.status === 'failed' && item.retryAt) || item.late || (typeof item.platform === 'string' && item.platform.includes('→'))) return 'warning'
}
function costText(item) {
  const prefix = item.costUncertain ? '~' : ''
  return prefix + (item.costUsd > 0 && item.costUsd < 0.01 ? '<1¢' : '$' + Number(item.costUsd).toFixed(2))
}
function itemEnd(item, root) {
  if (item.figure !== undefined) return [item.figure, item.words].filter(Boolean).join(' ')
  if (typeof item.costUsd === 'number') return costText(item)
  if (typeof item.platform === 'string') return item.platform
  if (typeof item.mib === 'number') return root.sort === 'cpu' && item.cpu != null ? item.cpu + '%' : item.mib + ' MiB'
  if (typeof item.state === 'string') return item.state
  if (typeof item.status === 'string' && item.status !== 'ready') return item.status
  if (typeof item.running === 'boolean') return item.running ? 'running' : ''
  if (typeof item.port === 'number') return ':' + item.port
  if (typeof item.ms === 'number') return Math.round(item.ms) + ' ms'
  return ''
}
function itemSub(item) {
  if (item.cause) return item.cause
  if (item.failure) return item.failure
  if (item.reason) return [item.reason, item.saved].filter(Boolean).join(' · ')
  if (item.departs) return [item.date, item.departs, item.late, ...(Array.isArray(item.changes) ? item.changes : [])].filter(Boolean).join(' · ')
  if (typeof item.tokens === 'number') return (item.tokensUncertain ? '~' : '') + item.tokens.toLocaleString() + ' tokens'
  return item.saved ?? item.route ?? item.operation ?? ''
}
function fallback(data) {
  if (!data || typeof data !== 'object') return null
  let list
  if (Array.isArray(data.apps)) {
    list = [...data.apps, ...(Array.isArray(data.jobs) ? data.jobs : []), ...(Array.isArray(data.exposures) ? data.exposures : [])]
  } else {
    const key = Object.keys(data).find(k => Array.isArray(data[k]))
    if (key) list = data[key]
  }
  const wrap = el('div', 'ui-mcp-fallback')
  if (Array.isArray(list)) {
    if (list.length === 0) {
      wrap.append(el('p', 'ui-mcp-empty', document.title + ': nothing to show'))
      return wrap
    }
    const rank = item => { const t = itemTone(item); return t === 'error' ? 0 : t === 'warning' ? 1 : 2 }
    const ordered = list.filter(x => x && typeof x === 'object').sort((a, b) => rank(a) - rank(b))
    if (ordered.length === 0) return null
    const ul = el('ul', 'ui-rows')
    for (const item of ordered) {
      const label = item.title ?? item.name ?? item.route ?? item.app ?? item.id ?? Object.values(item).find(v => typeof v === 'string' || typeof v === 'number') ?? ''
      const sub = itemSub(item)
      const end = itemEnd(item, data)
      if (!label && !sub && !end) continue
      const li = el('li', 'ui-row')
      const name = el('span', 'ui-row-name')
      const titleEl = typeof item.url === 'string' && /^https?:\\/\\//i.test(item.url)
        ? Object.assign(el('a', '', label), {href: item.url})
        : el('span', '', label)
      const tone = itemTone(item)
      name.append(titleEl)
      if (sub) {
        const subEl = el('span', '', sub)
        if (tone && !end) subEl.setAttribute('data-tone', tone)
        name.append(subEl)
      }
      li.append(name)
      if (end) {
        const endEl = el('span', 'ui-row-end', end)
        if (tone) endEl.setAttribute('data-tone', tone)
        li.append(endEl)
      }
      ul.append(li)
    }
    if (ul.childElementCount === 0) return null
    wrap.append(ul)
    return wrap
  }
  const pairs = Object.entries(data).filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
  if (pairs.length === 0) return null
  const ul = el('ul', 'ui-rows')
  for (const [k, v] of pairs) {
    const li = el('li', 'ui-row')
    li.append(el('span', 'ui-row-name', k), el('span', 'ui-row-end', v))
    ul.append(li)
  }
  wrap.append(ul)
  return wrap
}
async function receive(result) {
  const at = app.generation()
  reset()
  if (result?.isError) return failed(app.messageOf(app.textOf(result)) || 'The request failed.')
  let data
  try {
    data = result?.structuredContent ?? JSON.parse(app.textOf(result))
  } catch {
    return failed('The tool returned an incomplete result.')
  }
  if (!data || typeof data !== 'object') return failed('The tool returned an incomplete result.')
  try {
    const html = await render(data)
    if (app.generation() !== at) return
    if (typeof html !== 'string' || !html.trim()) throw new Error('Empty view')
    out.innerHTML = html
  } catch (error) {
    if (app.generation() !== at) return
    const local = fallback(data)
    if (!local) {
      return failed(error instanceof SyntaxError || error instanceof TypeError || !error?.message ? 'The tool returned an incomplete result.' : app.messageOf(error.message))
    }
    out.replaceChildren(local)
  }
  out.setAttribute('aria-busy', 'false')
  app.resize(false)
}
out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (!link || !/^https?:\\/\\//i.test(link.href)) return
  event.preventDefault()
  app.open(link.href).catch(error => { if (!/declined/i.test(error?.message ?? '')) failed(app.messageOf(error?.message) || 'Could not open link.') })
})
`

// The page a viewed tool's picture is drawn in. It has no script or stylesheet of its own: its `<tool>_view` answers with `renderMcp` markup built from the web primitives.
export function viewPage(tool: string, title: string, styles: string) {
	const document = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>
${styles}
${MCP_STYLE}
</style></head>
<body class="ui-mcp"><div id="problem" role="alert"></div><main id="out" aria-busy="true" tabindex="-1"></main>
<script>const TOOL = '${tool}'
${BRIDGE}
const out = document.getElementById('out'), problemBox = document.getElementById('problem')
function failed(message) {
  problemBox.textContent = document.title + ': ' + message
  out.setAttribute('aria-busy', 'false')
  app.resize(false)
}
${INLINE_RESULT}
app.started.catch(error => failed(app.messageOf(error?.message) || 'Could not connect to the host.'))
async function render(result) {
  const view = await app.call(TOOL + '_view', {result})
  return view?.html
}
</script></body></html>`
	return McpApps.resource({
		content: Effect.succeed(document),
		meta: {csp: {resourceDomains: []}, prefersBorder: false},
		name: title,
		uri: viewUri(tool)
	})
}
