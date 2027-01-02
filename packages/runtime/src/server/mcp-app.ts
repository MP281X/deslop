import {Array, Cause, Context, Effect, Function, Option, Ref, Schema} from 'effect'

import {McpApps} from 'effect/ai'
import type {Tool} from 'effect/ai'
import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import styles from '@deslop/components/web/card.css?inline'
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
})
// A picture that does not load leaves its own quiet box, never the browser's broken mark.
const NO_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
addEventListener('error', ({target}) => {
  if (target instanceof HTMLImageElement && target.src !== NO_PICTURE) target.src = NO_PICTURE
}, true)
`

// Where a tool's result carries its drawn picture: `_meta` reaches the host's page and never the model that called. The host keeps it with the chat, so nothing private goes in.
export const VIEW_META = 'deslop/view'

// A tool name as MCP allows it, safe to write into the page's script.
export type ToolName = Lowercase<string>

// The title of the page a tool's picture is drawn in, on the tool the model calls; `layerStructuredTools` serves the page beside it.
export class ViewTitle extends Context.Service<ViewTitle, string>()('@deslop/runtime/server/mcp-app/ViewTitle') {}

// Private to one call: `renderMcp` writes the drawn HTML here, and `layerStructuredTools` attaches it only to a successful result's `_meta`.
export const Picture = Context.Reference<Option.Option<Ref.Ref<Option.Option<string>>>>(
	'@deslop/runtime/server/mcp-app/Picture',
	{defaultValue: () => Option.none()}
)

// The page's address follows from its tool, so nothing else has to name it.
function viewUri(tool: string) {
	return `ui://deslop/${tool}` as const
}

// A tool with its picture: the server serves the page beside it and attaches what `renderMcp` drew in the handler to each successful result, so a card needs nothing from us once it is in the chat and keeps showing what the model saw.
export function viewed<
	const Name extends ToolName,
	Config extends {
		readonly failure: Schema.Top
		readonly failureMode: Tool.FailureMode
		readonly parameters: Schema.Top
		readonly success: Schema.Top
	},
	Requirements
>(tool: Tool.Tool<Name, Config, Requirements>, options: {readonly title: string}) {
	return tool.annotate(McpApps.ToolUi, {resourceUri: viewUri(tool.name)}).annotate(ViewTitle, options.title)
}

// Draws the card for the current tool call, leaving hydration state on the server. A render failure is logged and swallowed so the model keeps its answer and the card says its picture failed.
export function renderMcp(view: (h: WebHost) => View.Input<never>) {
	return Effect.flatMap(Picture, slot =>
		Option.match(slot, {
			onNone: () => Effect.void,
			onSome: ref => {
				const content = Html.component({message: Schema.Never, model: Schema.Null, name: 'McpView'}).make({
					init: Function.constNull,
					update: Function.constNull,
					view: h => h.div.class('ui-mcp').children(view(h))
				})
				return HtmlServer.renderToHtml(content, {}, {static: true}).pipe(
					Effect.flatMap(rendered =>
						// The renderer already logged the failure. Even a failed root leaves HTML comments.
						Ref.set(
							ref,
							Option.liftPredicate(rendered.html, () => Array.isReadonlyArrayEmpty(rendered.failures))
						)
					),
					Effect.catchCauseIf(
						cause => !Cause.hasInterruptsOnly(cause),
						Effect.fnUntraced(function* (cause) {
							yield* Ref.set(ref, Option.none())
							yield* Effect.logError('The MCP picture failed', cause)
						})
					)
				)
			}
		})
	)
}

// The page stands on the surface of the host's cards and fills the least height it gives one, which it keeps from loading to loaded.
const MCP_STYLE = `
html,body{margin:0;background:var(--raised)}
#out,.ui-mcp{display:flex;flex:1}
#out{min-height:80px}
.ui-mcp-told,#out:empty::before{margin:0;padding:12px;align-self:center;color:var(--muted);font:400 0.8125rem/1.25rem var(--font);overflow-wrap:anywhere}
#out:empty::before{content:'Loading…'}
`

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
export function viewPage(tool: string, title: string) {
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
		meta: {csp: {resourceDomains: []}, prefersBorder: true},
		name: title,
		uri: viewUri(tool)
	})
}
