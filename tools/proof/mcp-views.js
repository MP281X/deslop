// Serves every app's MCP views from its built server on scratch data and captures each in T3's place: light and dark at a narrow and a wide host width, plus one still of a view that followed the host from dark and wide to light and narrow.
// Usage, after `vp run build`: node tools/proof/mcp-views.js <out-dir> [app ...]
import {randomBytes} from 'node:crypto'
import {mkdirSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

import {openBrowser} from './browser.js'
import {openTools, startServer} from './servers.js'

const WIDTHS = {narrow: 380, wide: 760}
const THEMES = ['light', 'dark']
// T3 Code's real host style variables (from ReadOnlyThreadTimeline W2 + ownerWindow default palettes).
const HOST = {
	dark: {
		'--border-radius-md': '0.625rem',
		'--color-background-danger': '#301214',
		'--color-background-info': '#3b82f6',
		'--color-background-inverse': '#f5f5f5',
		'--color-background-primary': '#0a0a0a',
		'--color-background-secondary': '#111111',
		'--color-background-tertiary': '#111111',
		'--color-background-warning': '#312108',
		'--color-border-danger': '#fb414a',
		'--color-border-primary': '#191919',
		'--color-border-secondary': '#1e1e1e',
		'--color-ring-primary': '#346bf1',
		'--color-text-danger': '#ff6467',
		'--color-text-info': '#60a5fa',
		'--color-text-inverse': '#0a0a0a',
		'--color-text-primary': '#f5f5f5',
		'--color-text-secondary': '#818181',
		'--color-text-success': '#34d399',
		'--color-text-tertiary': '#818181',
		'--color-text-warning': '#ffb900',
		'--font-mono': '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
		'--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
	},
	light: {
		'--border-radius-md': '0.625rem',
		'--color-background-danger': '#fcebec',
		'--color-background-info': '#3b82f6',
		'--color-background-inverse': '#27272a',
		'--color-background-primary': '#fcfcfc',
		'--color-background-secondary': '#ffffff',
		'--color-background-tertiary': '#fafafa',
		'--color-background-warning': '#fcf4e8',
		'--color-border-danger': '#fb2c36',
		'--color-border-primary': '#e4e4e7',
		'--color-border-secondary': '#d4d4d8',
		'--color-ring-primary': '#1b4ed8',
		'--color-text-danger': '#c10007',
		'--color-text-info': '#1d4ed8',
		'--color-text-inverse': '#fcfcfc',
		'--color-text-primary': '#27272a',
		'--color-text-secondary': '#71717b',
		'--color-text-success': '#047857',
		'--color-text-tertiary': '#71717b',
		'--color-text-warning': '#bb4d00',
		'--font-mono': '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
		'--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
	}
}

const hex = bytes => randomBytes(bytes).toString('hex')
const minutesAgo = minutes => BigInt(Date.now() - minutes * 60_000) * 1_000_000n

// Scope's own OTLP intake fills its scratch store: a healthy request and a failed one whose failing span is nested, which its tiles count.
function scopeTraces() {
	const ok = hex(16)
	const failed = hex(16)
	const span = (traceId, spanId, parentSpanId, name, start, length, extra = {}) => ({
		attributes: [{key: 'http.route', value: {stringValue: name}}],
		endTimeUnixNano: String(minutesAgo(start) + BigInt(length) * 1_000_000n),
		kind: parentSpanId ? 1 : 2,
		name,
		parentSpanId: parentSpanId || undefined,
		spanId,
		startTimeUnixNano: String(minutesAgo(start)),
		status: {code: 1},
		traceId,
		...extra
	})
	const okRoot = hex(8)
	const failedRoot = hex(8)
	const spans = [
		span(ok, okRoot, '', 'GET /rides', 3, 182),
		span(ok, hex(8), okRoot, 'rides.list', 3, 140),
		span(ok, hex(8), okRoot, 'sql SELECT legs', 3, 38),
		span(failed, failedRoot, '', 'POST /trips/sync', 2, 2410, {status: {code: 2, message: 'Upstream answered 502'}}),
		span(failed, hex(8), failedRoot, 'airline.fetch', 2, 1200),
		span(failed, hex(8), failedRoot, 'airline.retry', 2, 1100, {status: {code: 2, message: 'Upstream answered 502'}})
	]
	const resource = {attributes: [{key: 'service.name', value: {stringValue: 'trips'}}]}
	const scope = {name: 'mcp-views'}
	return {body: {resourceSpans: [{resource, scopeSpans: [{scope, spans}]}]}, failed}
}

const uuid = n => `0193f0c2-7a3b-7c1d-8e2f-${String(n).padStart(12, '0')}`
const hoursAhead = hours => Date.now() + hours * 3_600_000

// A trip of two trains within the hour on the scratch board, the first late and moved to another platform, so the itinerary draws what a traveller has to look at.
const SCRATCH_LEGS = ['00000000-0000-4000-8000-00000000beef', '00000000-0000-4000-8000-00000000bee2']
const PLACES = {
	milan: JSON.stringify({city: 'Milan', name: 'Milano Centrale', timeZone: 'Europe/Rome'}),
	udine: JSON.stringify({city: 'Udine', name: 'Udine', timeZone: 'Europe/Rome'}),
	verona: JSON.stringify({city: 'Verona', name: 'Verona Porta Nuova', timeZone: 'Europe/Rome'})
}
const seated = (coach, seat) => JSON.stringify({boardingPass: false, coach, seat, status: 'confirmed'})
const report = live => JSON.stringify({checkedAt: Date.now(), state: 'scheduled', ...live})
// Three scratch saves the notes view reads again by id: one ready with tags, one still reading, one failed with a long title.
const NOTES = [
	{
		id: uuid(1),
		saved: '2026-12-16T09:12:00Z',
		status: 'ready',
		summary: 'Two base colours and one accent, only on the primary action.',
		tags: ['design', 'color'],
		title: 'Picking a palette for a dense tool',
		url: 'https://example.com/palette'
	},
	{
		id: uuid(2),
		saved: '2026-12-15T18:40:00Z',
		status: 'organizing',
		summary: '',
		tags: [],
		title: 'Counting clicks per journey',
		url: 'https://example.com/clicks'
	},
	{
		id: uuid(3),
		saved: '2026-12-14T07:05:00Z',
		status: 'failed',
		summary: 'The page answered 403.',
		tags: ['web'],
		title: 'A very long title that has to wrap or truncate when the host gives the reply a phone-sized width'
	}
]
const quoted = value => (value === null || value === undefined ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`)

// Each view draws the model's result through its served `<tool>_view`, which mounts the page's own region: `args` calls the real tool on the scratch server, `result` stands in for what the model received, and `scratch` writes the app's scratch database for the captures with the rows the view reads.
const VIEWS = [
	{
		app: 'gateway',
		args: {},
		scratch: `INSERT INTO ai_keys (keyId, owner, provider, secret, last4, lastStatus, refusedCalls, refusedSince) VALUES ('proof-anthropic', 'github:0', 'anthropic', 'scratch', 'x7Qa', 200, 0, NULL), ('proof-opencode', 'github:0', 'opencode', 'scratch', 'k2Lm', 401, 86, ${hoursAhead(-2)})`,
		tool: 'list_ai_keys'
	},
	{app: 'deploy', args: {}, tool: 'list_apps'},
	{app: 'deploy', args: {app: 'stash'}, name: 'list_apps-one', tool: 'list_apps'},
	{app: 'deploy', args: {}, tool: 'read_resource_history'},
	{app: 'scope', args: {}, tool: 'check_apps'},
	{app: 'scope', args: {app: 'trips'}, name: 'check_apps-one', tool: 'check_apps'},
	{
		app: 'trips',
		args: {},
		scratch: `INSERT INTO rides (id, airline, airlineCode, number, "from", "to", departs, arrives, live, reservation, mode) VALUES ('${SCRATCH_LEGS[0]}', 'Trenitalia', 'FR', '9737', ${quoted(PLACES.milan)}, ${quoted(PLACES.verona)}, ${hoursAhead(0.1)}, ${hoursAhead(1.3)}, ${quoted(report({arrivalEstimated: hoursAhead(1.5), departureEstimated: hoursAhead(0.3), departureGate: '9', previousGate: '7'}))}, ${quoted(seated('8', '7B'))}, 'train'), ('${SCRATCH_LEGS[1]}', 'Trenitalia', 'RV', '3522', ${quoted(PLACES.verona)}, ${quoted(PLACES.udine)}, ${hoursAhead(1.65)}, ${hoursAhead(3.6)}, ${quoted(report({departureGate: '2'}))}, ${quoted(seated('4', '12A'))}, 'train')`,
		tool: 'show_itinerary'
	},
	{
		app: 'stash',
		// The first page of a longer list, so the view says how many of how many.
		result: {notes: NOTES, total: 42},
		scratch: [
			`INSERT INTO notes (id, createdAt, source, status, title, summary, text, url, issue) VALUES ${NOTES.map(
				note =>
					`(${quoted(note.id)}, ${Date.parse(note.saved)}, 'Website', ${quoted(note.status)}, ${quoted(note.title)}, ${quoted(note.summary)}, '', ${quoted(note.url)}, ${note.status === 'failed' ? quoted('The link answered with status 403.') : 'NULL'})`
			).join(', ')}`,
			`INSERT OR IGNORE INTO tags (name) VALUES ('design'), ('color'), ('web')`,
			`INSERT INTO note_tags (noteId, tag, position) VALUES (${quoted(uuid(1))}, 'design', 0), (${quoted(uuid(1))}, 'color', 1), (${quoted(uuid(3))}, 'web', 0)`
		].join(';\n'),
		tool: 'search_notes'
	},
	{
		app: 'gateway',
		args: {range: '30d'},
		scratch: `INSERT INTO ai_calls (owner, at, app, model, provider, costUsd, costUncertain, tokens, tokensUncertain) VALUES ('github:0', ${hoursAhead(-1)}, 'stash', 'claude-haiku-5-5', 'anthropic', 3.9, 1, 1240000, 0), ('github:0', ${hoursAhead(-30)}, 'stash', 'gemini-4-neon', 'opencode', 0.8, 0, 210000, 0), ('github:0', ${hoursAhead(-9)}, 'trips', 'claude-haiku-5-5', 'anthropic', 0.03, 1, 8000, 0)`,
		tool: 'read_ai_use'
	}
]

const viewName = view => `${view.app}-${view.name ?? view.tool}`

const MCP_APP_DOCUMENT_MESSAGE = 't3-mcp-app-document'
const MCP_APP_DOCUMENT_TIMEOUT_MS = 5000
const MCP_APP_MIN_HEIGHT = 80
const MCP_APP_DEFAULT_HEIGHT = 320
const MCP_APP_MAX_HEIGHT = 2000
const MCP_APP_MOBILE_MAX_HEIGHT = 420
const MAX_MESSAGE_BYTES = 256 * 1024

// T3's sandbox policy for a view, so a capture fails where T3 would.
function contentSecurityPolicy(csp = {}) {
	const domains = (csp.resourceDomains ?? []).join(' ')
	return [
		"default-src 'none'",
		`script-src 'unsafe-inline' ${domains}`,
		`style-src 'unsafe-inline' ${domains}`,
		`img-src data: blob: ${domains}`,
		`font-src data: ${domains}`,
		`media-src data: blob: ${domains}`,
		"connect-src 'none'",
		'frame-src blob:',
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'"
	]
		.map(part => part.trim())
		.join('; ')
}

// T3's exact server-side HTML injection pipeline: CSP meta, theme bootstrap, cookie bootstrap, and document-bound MessageChannel proof.
function injectT3Bootstraps(html, policy, proof) {
	const meta = `<meta http-equiv="Content-Security-Policy" content="${policy.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}">`
	const themeScript = `<script>(() => {
  try {
    const initial = new URLSearchParams(location.search).get('t3-color-scheme')
    if (initial === 'light' || initial === 'dark') {
      const m = document.createElement('meta'); m.name = 'color-scheme'; m.content = initial; document.head.append(m)
    }
  } catch {}
  window.addEventListener('message', event => {
    if (event.source !== window.parent) return
    const msg = event.data
    if (!msg || msg.jsonrpc !== '2.0') return
    const theme = msg.method === 'ui/notifications/host-context-changed' ? msg.params?.theme : msg.id !== undefined && msg.method === undefined ? msg.result?.hostContext?.theme : undefined
    if (theme === 'light' || theme === 'dark') document.documentElement.style.colorScheme = theme
  })
})()</script>`
	const cookieScript = `<script>(function(){try{void document.cookie;}catch(error){if(error&&error.name==='SecurityError'){Object.defineProperty(document,'cookie',{configurable:true,get:function(){return '';},set:function(){}});}}})()</script>`
	const docScript = `<script>(function(){
var host=window.parent,channel=new MessageChannel(),port=channel.port1,live=true;
var post=port.postMessage.bind(port),close=port.close.bind(port);
var check=new Event('t3-mcp-app-document-check'),confirmed=false;
var checkDocument=document.dispatchEvent.bind(document);
document.addEventListener(check.type,function(event){if(event===check)confirmed=true;},true);
document.currentScript.remove();
function stop(){if(!live)return;live=false;post({closed:true});close();}
window.addEventListener('pagehide',function(event){if(event.isTrusted)stop();},true);
port.onmessage=function(event){
  var data=event.data;
  if(!live||!data)return;
  confirmed=false;checkDocument(check);
  if(!confirmed){stop();return;}
  if('alive' in data)post({alive:data.alive});
  else{var relayed=new MessageEvent('message',{data:data.message,origin:data.origin});Object.defineProperty(relayed,'source',{value:host});window.dispatchEvent(relayed);}
};
host.postMessage({t3:${JSON.stringify(MCP_APP_DOCUMENT_MESSAGE)},proof:${JSON.stringify(proof).replaceAll('<', '\\u003c')}},'*',[channel.port2]);
})()</script>`
	const doctype = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(html)
	return doctype
		? `${doctype[0]}${meta}${docScript}${cookieScript}${themeScript}${html.slice(doctype[0].length)}`
		: `<!doctype html>${meta}${docScript}${cookieScript}${themeScript}${html}`
}

const sleep = ms => new Promise(done => setTimeout(done, ms))

// Mirrors T3 Code's real host (attachMcpAppDocumentLink + makeMcpAppHost + mobile/web height clamping + 256 KiB message limit) with fault modes so reliability fixes are proved against T3's real protocol.
const HOST_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
html{color-scheme:light;background:#fcfcfc}html[data-theme=dark]{color-scheme:dark;background:#0a0a0a}
body{margin:0;padding:16px}
#box{overflow:hidden}
#box.framed{box-sizing:content-box;border:1px solid #191919;border-radius:10px}
iframe{display:block;border:0;width:100%;height:100%}
</style></head><body><div id="box"></div><script type="module">
const query = new URLSearchParams(location.search)
const box = document.getElementById('box')
const viewId = query.get('view')
const data = await fetch('/scenario?view=' + encodeURIComponent(viewId)).then(response => response.json())
const bare = query.get('bare') === '1'
const mode = query.get('mode') || ''
const mobile = query.get('mobile') === '1'
const initialWidth = Number(query.get('width'))
const host = {theme: query.get('theme'), width: initialWidth, displayMode: 'inline', named: mode !== 'stopped-session' && mode !== 'late-name'}
const VARIABLES = ${JSON.stringify(HOST)}
const MAX_BYTES = ${MAX_MESSAGE_BYTES}
const MIN_H = ${MCP_APP_MIN_HEIGHT}
const MAX_H = mobile ? ${MCP_APP_MOBILE_MAX_HEIGHT} : ${MCP_APP_MAX_HEIGHT}
const DEFAULT_H = mobile ? ${MCP_APP_MOBILE_MAX_HEIGHT} : ${MCP_APP_DEFAULT_HEIGHT}
const encoder = new TextEncoder()
window.heights = []
window.hostEvents = []
window.oversizedRejected = false
window.callCount = 0
window.linkOpenAttempts = 0
let port, frame, sent, unconfirmed, nextProbe, handshakeTimeout, loaded, live, initialized, hostReqId = 0
const hostRequests = new Map()
const clamp = h => Math.round(Math.min(MAX_H, Math.max(MIN_H, h)))
const context = () => bare ? {toolInfo: {tool: {name: data.app + '__' + data.tool}}} : ({
  theme: host.theme,
  styles: {variables: VARIABLES[host.theme]},
  displayMode: host.displayMode,
  availableDisplayModes: ['inline', 'fullscreen'],
  containerDimensions: host.displayMode === 'fullscreen' ? {width: host.width, height: 900} : {width: host.width, maxHeight: MAX_H},
  platform: mobile ? 'mobile' : 'web',
  locale: 'en-US',
  timeZone: 'Europe/Rome',
  deviceCapabilities: {touch: mobile, hover: !mobile},
  safeAreaInsets: {top: 0, right: 0, bottom: 0, left: 0},
  ...(host.named ? {toolInfo: {tool: {name: data.app + '__' + data.tool}}} : {})
})
const draw = () => {
  document.documentElement.dataset.theme = host.theme
  box.style.width = host.width + 'px'
  if (host.width === 0) box.style.visibility = 'hidden'
  else box.style.visibility = ''
}
const post = message => { if (live && port) port.postMessage({message: {jsonrpc: '2.0', ...message}, origin: location.origin}) }
window.setHost = next => {
  Object.assign(host, next)
  draw()
  if (!initialized) return
  const now = context(), changed = {}
  for (const key of Object.keys(now)) if (JSON.stringify(now[key]) !== JSON.stringify(sent?.[key])) changed[key] = now[key]
  sent = now
  if (Object.keys(changed).length > 0) post({method: 'ui/notifications/host-context-changed', params: changed})
}
window.deliverResult = result => post({method: 'ui/notifications/tool-result', params: result ?? data.result})
window.teardownFrame = () => new Promise(resolve => {
  if (!initialized) return resolve({elapsed: 0, answered: false})
  const id = 't3-host-' + (hostReqId++)
  const started = performance.now()
  const timer = setTimeout(() => { hostRequests.delete(id); resolve({elapsed: performance.now() - started, answered: false}) }, 2000)
  hostRequests.set(id, () => { clearTimeout(timer); resolve({elapsed: performance.now() - started, answered: true}) })
  post({id, method: 'ui/resource-teardown', params: {}})
})
function makePayloadResult() {
  if (mode === 'tool-error') return {content: [{type: 'text', text: JSON.stringify({_tag: 'NotesError', message: 'No note matches.'})}], isError: true}
  if (mode === 'oversized-result') {
    const big = {notes: Array.from({length: 40}, (_, i) => ({id: '0193f0c2-7a3b-7c1d-8e2f-' + String(i).padStart(12, '0'), saved: '2026-12-25', status: 'ready', summary: 'x'.repeat(7000), tags: [], title: 'Note ' + i, url: 'https://example.com/' + i})), total: 40}
    return {content: [{type: 'text', text: JSON.stringify(big)}], isError: false, structuredContent: big}
  }
  return data.result
}
async function deliverFromFrame(message) {
  if (!message || message.jsonrpc !== '2.0') return
  const json = JSON.stringify(message)
  if (encoder.encode(json).byteLength > MAX_BYTES) {
    window.oversizedRejected = true
    if (message.id !== undefined) post({id: message.id, error: {code: -32600, message: 'Message too large.'}})
    return
  }
  if (typeof message.method !== 'string') {
    const finish = hostRequests.get(String(message.id))
    if (finish) { hostRequests.delete(String(message.id)); finish() }
    return
  }
  if (message.method === 'ui/initialize') {
    sent = context()
    return post({id: message.id, result: {protocolVersion: message.params.protocolVersion, hostInfo: {name: 't3-code', version: '1'}, hostCapabilities: {openLinks: {}, serverTools: {}}, hostContext: sent}})
  }
  if (message.method === 'ui/notifications/initialized') {
    initialized = true
    post({method: 'ui/notifications/tool-input', params: {arguments: data.arguments}})
    if (mode !== 'missing-result') post({method: 'ui/notifications/tool-result', params: makePayloadResult()})
    return
  }
  if (message.method === 'ui/notifications/size-changed') {
    if (host.displayMode === 'fullscreen') return
    window.heights.push(message.params.height)
    box.style.height = clamp(message.params.height) + 'px'
    return
  }
  if (message.method === 'ui/open-link') {
    window.linkOpenAttempts++
    if (mode === 'decline-link') return post({id: message.id, error: {code: -32000, message: 'Declined by the user.'}})
    return post({id: message.id, result: {}})
  }
  if (message.method === 'tools/call') {
    window.callCount++
    if (mode === 'stopped-session') {
      return post({id: message.id, error: {code: -32000, message: "The app's thread is not running. Send a message in the thread that created it to use the app again."}})
    }
    if (mode === 'late-name' && !message.params.name.startsWith(data.app + '__')) {
      return post({id: message.id, error: {code: -32000, message: 'This app cannot call that tool.'}})
    }
    if (mode === 'schema-drift') {
      return post({id: message.id, error: {code: -32000, message: "The app's MCP server request failed."}})
    }
    if (mode === 'server-restart' && window.callCount === 1) {
      return post({id: message.id, error: {code: -32000, message: "The app's MCP server request failed."}})
    }
    const name = message.params.name.replace(data.app + '__', '')
    const answer = await fetch('/call', {method: 'POST', body: JSON.stringify({app: data.app, name, arguments: message.params.arguments})}).then(response => response.json())
    return post(answer.error ? {id: message.id, error: answer.error} : {id: message.id, result: answer.result})
  }
  if (message.id !== undefined) post({id: message.id, result: {}})
}
window.mountFrame = () => {
  clearTimeout(handshakeTimeout)
  if (port) { port.onmessage = null; port.close(); port = undefined }
  box.replaceChildren()
  box.className = data.prefersBorder ? 'framed' : ''
  box.style.height = DEFAULT_H + 'px'
  const proof = crypto.randomUUID()
  unconfirmed = new Map(); nextProbe = 0; loaded = false; live = true; initialized = false
  frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts allow-forms')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.addEventListener('load', () => {
    if (!live) return
    if (loaded) { live = false; window.hostEvents.push(port ? 'navigated' : 'unlinked') }
    else if (!port) handshakeTimeout = setTimeout(() => { live = false; window.hostEvents.push('unlinked') }, ${MCP_APP_DOCUMENT_TIMEOUT_MS})
    loaded = true
  })
  frame.dataset.proof = proof
  frame.src = '/app?view=' + encodeURIComponent(viewId) + '&proof=' + encodeURIComponent(proof) + '&t3-color-scheme=' + encodeURIComponent(host.theme)
  box.append(frame)
}
addEventListener('message', event => {
  if (!live || !frame || event.source !== frame.contentWindow) return
  if (!port) {
    const candidate = event.ports[0]
    if (event.data?.t3 !== ${JSON.stringify(MCP_APP_DOCUMENT_MESSAGE)} || event.data?.proof !== frame.dataset.proof || event.ports.length !== 1 || !candidate) {
      for (const p of event.ports) p.close()
      live = false; window.hostEvents.push('unlinked')
      return
    }
    clearTimeout(handshakeTimeout)
    port = candidate
    port.onmessage = reply => {
      if (!live || !reply.data) return
      if (reply.data.closed === true) { live = false; window.hostEvents.push('navigated'); return }
      const key = reply.data.alive
      if (typeof key !== 'number' || !unconfirmed.has(key)) return
      const payload = unconfirmed.get(key)
      unconfirmed.delete(key)
      void deliverFromFrame(payload)
    }
    return
  }
  unconfirmed.set(nextProbe, event.data)
  port.postMessage({alive: nextProbe++})
})
draw()
window.mountFrame()
</script></body></html>`

// Waits inside the sandboxed view until it has drawn its answer or its failure and its fonts are in.
async function settled(browser, base, timeout = 60_000) {
	const started = Date.now()
	for (;;) {
		const {frameTree} = await browser.page('Page.getFrameTree')
		const child = frameTree.childFrames?.[0]?.frame
		if (child?.url?.startsWith(`${base}/app`)) {
			const world = await browser
				.page('Page.createIsolatedWorld', {frameId: child.id, worldName: 'mcp-views'})
				.catch(() => undefined)
			if (world) {
				const {result} = await browser.page('Runtime.evaluate', {
					awaitPromise: true,
					contextId: world.executionContextId,
					expression: `(async () => {
  const out = document.getElementById('out'), problem = document.getElementById('problem')
  if (!out || (out.getAttribute('aria-busy') !== 'false' && !problem.textContent)) return null
  await document.fonts.ready
  return JSON.stringify({fallback: Boolean(out.querySelector('.ui-mcp-fallback')), problem: problem.textContent || (out.textContent.trim() || out.querySelector('img, svg') ? '' : 'The view drew nothing.'), text: out.textContent.trim(), height: Math.ceil(document.body.getBoundingClientRect().height), fonts: [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family)})
})()`,
					returnByValue: true
				})
				if (result.value)
					return {...JSON.parse(result.value), elapsed: Date.now() - started, world: world.executionContextId}
			}
		}
		if (Date.now() - started > timeout) throw new Error('The view never drew its answer.')
		await sleep(100)
	}
}

const evaluate = (browser, expression, contextId) =>
	browser
		.page('Runtime.evaluate', {awaitPromise: true, contextId, expression, returnByValue: true})
		.then(({result}) => result.value)

async function hostHeight(browser) {
	await sleep(300)
	return evaluate(browser, `Math.ceil(document.body.getBoundingClientRect().height)`)
}

async function load(browser, base, view, theme, width, options = {}) {
	await browser.page('Emulation.setDeviceMetricsOverride', {
		deviceScaleFactor: 2,
		height: 900,
		mobile: false,
		width: Math.max(width, 380) + 32
	})
	// The narrow one is a phone, held in a hand.
	await browser.page('Emulation.setTouchEmulationEnabled', {enabled: width <= WIDTHS.narrow})
	// The machine prefers the other scheme, so only the host's theme can make the view match it.
	await browser.page('Emulation.setEmulatedMedia', {
		features: [{name: 'prefers-color-scheme', value: options.bare ? theme : theme === 'dark' ? 'light' : 'dark'}]
	})
	const params = new URLSearchParams({
		theme,
		view: viewName(view),
		width: String(width),
		...(options.bare ? {bare: '1'} : {}),
		...(options.mobile ? {mobile: '1'} : {}),
		...(options.mode ? {mode: options.mode} : {})
	})
	await browser.page('Page.navigate', {url: `${base}/host?${params}`})
	return options.wait === false ? undefined : settled(browser, base, options.timeout)
}

async function toggleOpen(browser, world) {
	return evaluate(
		browser,
		`(() => {
  const summary = document.querySelector('summary.ui-answer-line')
  if (!summary) return false
  summary.click()
  return true
})()`,
		world
	)
}

async function capture(browser, file, width, height) {
	const {data} = await browser.page('Page.captureScreenshot', {
		captureBeyondViewport: true,
		clip: {height, scale: 1, width: width + 32, x: 0, y: 0},
		format: 'png'
	})
	writeFileSync(file, Buffer.from(data, 'base64'))
}

async function main() {
	const [out, ...only] = process.argv.slice(2)
	if (!out) throw new Error('Usage: node mcp-views.js <out-dir> [app ...]')
	const unknown = only.filter(app => !VIEWS.some(view => view.app === app))
	if (unknown.length > 0) throw new Error(`No views in: ${unknown.join(', ')}`)
	mkdirSync(out, {recursive: true})
	const views = VIEWS.filter(view => only.length === 0 || only.includes(view.app))
	const apps = [...new Set(views.map(view => view.app))]
	const servers = new Map()
	for (const app of apps) {
		const server = await startServer(app)
		servers.set(app, server)
		server.rpc = await openTools(server)
		console.log(`${app} serving on ${servers.get(app).port}`)
	}
	if (servers.has('scope')) {
		const {body, failed} = scopeTraces()
		const {port, rpc} = servers.get('scope')
		const response = await fetch(`http://127.0.0.1:${port}/v1/traces`, {
			body: JSON.stringify(body),
			headers: {'content-type': 'application/json'},
			method: 'POST'
		})
		if (!response.ok) throw new Error(`Scope refused the traces: ${response.status}`)
		// The intake writes in batches.
		for (let attempt = 0; attempt < 40; attempt++) {
			const answer = await rpc('tools/call', {arguments: {id: failed}, name: 'show_trace'})
			if (!answer.result?.isError) break
			await sleep(500)
		}
	}
	// Each view's scratch rows land before any tool reads them, so a real tool's answer and its view agree.
	for (const view of views.filter(each => each.scratch)) {
		const database = new DatabaseSync(servers.get(view.app).store)
		database.exec(view.scratch)
		database.close()
	}
	const scenarios = new Map()
	for (const view of views) {
		const server = servers.get(view.app)
		const listed = (await server.rpc('tools/list', {})).result.tools.find(tool => tool.name === view.tool)
		if (!listed) throw new Error(`${view.app} lists no ${view.tool}`)
		const uri = listed._meta.ui.resourceUri
		const resource = (await server.rpc('resources/read', {uri})).result.contents[0]
		const input = view.args ?? {}
		const result = view.result
			? {content: [{text: JSON.stringify(view.result), type: 'text'}], isError: false, structuredContent: view.result}
			: (await server.rpc('tools/call', {arguments: input, name: view.tool})).result
		scenarios.set(viewName(view), {
			app: view.app,
			arguments: input,
			html: resource.text,
			policy: contentSecurityPolicy(resource._meta?.ui?.csp),
			prefersBorder: resource._meta?.ui?.prefersBorder === true,
			result,
			tool: view.tool
		})
	}
	const http = createServer(async (request, response) => {
		const url = new URL(request.url, 'http://localhost')
		if (url.pathname === '/host') return response.writeHead(200, {'content-type': 'text/html'}).end(HOST_PAGE)
		if (url.pathname === '/app') {
			const scenario = scenarios.get(url.searchParams.get('view'))
			if (!scenario) return response.writeHead(404).end()
			const proof = url.searchParams.get('proof') ?? ''
			return response
				.writeHead(200, {
					'cache-control': 'private, no-store',
					'content-type': 'text/html; charset=utf-8',
					'referrer-policy': 'no-referrer'
				})
				.end(injectT3Bootstraps(scenario.html, scenario.policy, proof))
		}
		if (url.pathname === '/scenario') {
			const scenario = scenarios.get(url.searchParams.get('view'))
			if (!scenario) return response.writeHead(404).end()
			const {html: _html, policy: _policy, ...meta} = scenario
			return response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(meta))
		}
		if (url.pathname === '/call') {
			let body = ''
			for await (const chunk of request) body += chunk
			const call = JSON.parse(body)
			const answer = await servers.get(call.app).rpc('tools/call', {arguments: call.arguments, name: call.name})
			return response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(answer))
		}
		response.writeHead(404).end()
	})
	await new Promise(done => http.listen(0, '127.0.0.1', done))
	const base = `http://127.0.0.1:${http.address().port}`
	const browser = await openBrowser(['--hide-scrollbars', '--force-color-profile=srgb'])
	const report = []
	for (const view of views) {
		for (const theme of THEMES) {
			for (const [size, width] of Object.entries(WIDTHS)) {
				const state = await load(browser, base, view, theme, width, {mobile: size === 'narrow'})
				const closedHeight = await hostHeight(browser)
				const heights = await evaluate(browser, `JSON.stringify(window.heights)`)
				const events = JSON.parse(await evaluate(browser, `JSON.stringify(window.hostEvents)`))
				const file = join(out, `${viewName(view)}-${size}-${theme}.png`)
				await capture(browser, file, width, closedHeight)
				const problem =
					state.problem ||
					(state.fallback ? 'Fell back to local view instead of server view.' : undefined) ||
					(events.length > 0 ? `Host reported relay events: ${events.join(', ')}` : undefined)
				report.push({
					file,
					fonts: [...new Set(state.fonts)],
					height: state.height,
					heights: JSON.parse(heights),
					problem
				})
				console.log(`${file} (${state.height}px)${problem ? `  PROBLEM: ${problem}` : ''}`)
				// Also capture the expanded card once tapped, and verify closing restores the exact collapsed height.
				if (await toggleOpen(browser, state.world)) {
					const openHeight = await hostHeight(browser)
					const openFile = join(out, `${viewName(view)}-${size}-${theme}-open.png`)
					await capture(browser, openFile, width, openHeight)
					console.log(`${openFile} (${openHeight}px)`)
					await toggleOpen(browser, state.world)
					const restoredHeight = await hostHeight(browser)
					if (restoredHeight !== closedHeight) {
						report.push({
							file: openFile,
							problem: `Height after closing (${restoredHeight}px) did not return to collapsed height (${closedHeight}px).`
						})
					}
				}
			}
		}
	}
	// It shows the same as its `-narrow-light` still, or the view no longer follows T3.
	const file = join(out, `${viewName(views[0])}-followed.png`)
	const followedState = await load(browser, base, views[0], 'dark', WIDTHS.wide)
	await evaluate(browser, `setHost({theme: 'light', width: ${WIDTHS.narrow}})`)
	await capture(browser, file, WIDTHS.narrow, await hostHeight(browser))
	console.log(file)
	if (await toggleOpen(browser, followedState.world)) {
		const openFile = join(out, `${viewName(views[0])}-followed-open.png`)
		await capture(browser, openFile, WIDTHS.narrow, await hostHeight(browser))
		console.log(openFile)
	}
	// A bare host that hands over no theme or style variables still draws sensibly.
	const bareFile = join(out, `${viewName(views[0])}-bare-dark.png`)
	const bareState = await load(browser, base, views[0], 'dark', WIDTHS.wide, {bare: true})
	await toggleOpen(browser, bareState.world)
	await capture(browser, bareFile, WIDTHS.wide, await hostHeight(browser))
	console.log(bareFile)
	await proveReliability(browser, base, views, out, report)
	writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, '\t'))
	process.exit(report.some(shot => shot.problem) ? 1 : 0)
}

async function proveReliability(browser, base, views, out, report) {
	const check = (name, ok, detail) => {
		console.log(`reliability:${name}  ${ok ? 'OK' : `FAIL: ${detail}`}`)
		if (!ok) report.push({file: `reliability:${name}`, problem: detail})
	}
	const sample = views.find(v => v.app === 'scope') ?? views[0]
	const stashView = views.find(v => v.app === 'stash') ?? sample

	// 1. Stopped thread session across every app: T3 refuses toolInfo & callTool; every card draws stored result locally without a 5 s stall.
	for (const view of views) {
		const stopped = await load(browser, base, view, 'dark', WIDTHS.narrow, {mobile: true, mode: 'stopped-session'})
		if (view === sample) {
			await capture(browser, join(out, 'reliability-stopped-session.png'), WIDTHS.narrow, await hostHeight(browser))
		}
		check(
			`stopped-session:${viewName(view)}`,
			!stopped.problem && stopped.fallback && stopped.text.length > 0 && stopped.elapsed < 2500,
			`problem=${stopped.problem || 'none'} fallback=${stopped.fallback} elapsed=${stopped.elapsed}ms text=${stopped.text.slice(0, 60)}`
		)
	}

	// 2. Transient server restart (T3's real failure message on first call, success on retry): retries and draws full server view (not fallback).
	const restarted = await load(browser, base, sample, 'dark', WIDTHS.narrow, {mobile: true, mode: 'server-restart'})
	const callsAfterRestart = await evaluate(browser, `window.callCount`)
	check(
		'server-restart-retry',
		!restarted.problem && !restarted.fallback && callsAfterRestart === 2 && restarted.text.length > 0,
		`problem=${restarted.problem || 'none'} fallback=${restarted.fallback} calls=${callsAfterRestart}`
	)

	// 3. Schema drift on reopened old chat: repeated failure from <tool>_view falls back cleanly.
	const drifted = await load(browser, base, sample, 'dark', WIDTHS.narrow, {mobile: true, mode: 'schema-drift'})
	check(
		'schema-drift',
		!drifted.problem && drifted.fallback && drifted.text.length > 0,
		`problem=${drifted.problem || 'none'} fallback=${drifted.fallback}`
	)

	// 4. Oversized result (>256 KiB): skips doomed tools/call past T3's MAX_MESSAGE_BYTES and draws locally.
	const oversized = await load(browser, base, stashView, 'dark', WIDTHS.narrow, {
		mobile: true,
		mode: 'oversized-result'
	})
	const rejected = await evaluate(browser, `window.oversizedRejected`)
	check(
		'oversized-result',
		!oversized.problem && oversized.fallback && !rejected && oversized.text.includes('Note 0'),
		`problem=${oversized.problem || 'none'} fallback=${oversized.fallback} rejected=${rejected}`
	)

	// 5. Late toolInfo on a prefixed host: falls back immediately, then upgrades to full server view once the prefix arrives.
	const lateName = await load(browser, base, sample, 'dark', WIDTHS.narrow, {mobile: true, mode: 'late-name'})
	await sleep(300)
	await evaluate(browser, `setHost({named: true})`)
	await sleep(400)
	const upgraded = await settled(browser, base, 10_000)
	check(
		'late-name-upgrade',
		lateName.fallback && !upgraded.problem && !upgraded.fallback && upgraded.text.length > 0,
		`beforeFallback=${lateName.fallback} afterFallback=${upgraded.fallback} problem=${upgraded.problem || 'none'}`
	)

	// 6. Tool error with JSON payload: shows one quiet line, never raw JSON or Loading….
	const errored = await load(browser, base, stashView, 'dark', WIDTHS.narrow, {mobile: true, mode: 'tool-error'})
	const errFile = join(out, 'reliability-tool-error.png')
	await capture(browser, errFile, WIDTHS.narrow, await hostHeight(browser))
	check(
		'tool-error',
		errored.problem.includes('No note matches.') && !errored.problem.includes('_tag'),
		`problem=${errored.problem}`
	)

	// 7. Missing/expired result (e.g. after compaction): times out to neutral quiet line, then recovers to server view if late result arrives.
	const missing = await load(browser, base, sample, 'dark', WIDTHS.narrow, {
		mobile: true,
		mode: 'missing-result',
		timeout: 15_000
	})
	check(
		'missing-result-timeout',
		!missing.problem && missing.text.includes('no result available'),
		`problem=${missing.problem || 'none'} text=${missing.text} elapsed=${missing.elapsed}ms`
	)
	await evaluate(browser, `deliverResult()`)
	await sleep(300)
	const recovered = await settled(browser, base, 10_000)
	check(
		'late-result-recovery',
		!recovered.problem && !recovered.fallback && recovered.text.length > 0,
		`problem=${recovered.problem || 'none'} fallback=${recovered.fallback}`
	)

	// 8. Hidden / 0-wide frame: reports no bogus height while width is 0, then reports once visible.
	await load(browser, base, sample, 'dark', 0, {mobile: true, wait: false})
	await sleep(600)
	const zeroHeights = JSON.parse(await evaluate(browser, `JSON.stringify(window.heights)`))
	await evaluate(browser, `setHost({width: ${WIDTHS.narrow}})`)
	const visible = await settled(browser, base, 10_000)
	const afterVisibleHeights = JSON.parse(await evaluate(browser, `JSON.stringify(window.heights)`))
	check(
		'zero-width-hidden',
		zeroHeights.length === 0 && afterVisibleHeights.length > 0 && !visible.problem && !visible.fallback,
		`zeroHeights=${JSON.stringify(zeroHeights)} after=${JSON.stringify(afterVisibleHeights)} fallback=${visible.fallback}`
	)

	// 9. Fullscreen -> inline height recovery: height changes while fullscreen are re-reported on returning inline.
	const fsState = await load(browser, base, sample, 'dark', WIDTHS.wide)
	const beforeFs = await hostHeight(browser)
	await evaluate(browser, `setHost({displayMode: 'fullscreen'})`)
	await sleep(100)
	const openedInFs = await toggleOpen(browser, fsState.world)
	await sleep(150)
	await evaluate(browser, `setHost({displayMode: 'inline'})`)
	const afterFs = await hostHeight(browser)
	check(
		'fullscreen-inline-height',
		!openedInFs || afterFs > beforeFs,
		`openedInFs=${openedInFs} beforeFs=${beforeFs} afterFs=${afterFs}`
	)

	// 10. Fast teardown: answers ui/resource-teardown immediately instead of blocking T3 for 2000 ms.
	const teardown = await evaluate(browser, `teardownFrame()`)
	check(
		'teardown-fast',
		teardown.answered === true && teardown.elapsed < 500,
		`answered=${teardown.answered} elapsed=${Math.round(teardown.elapsed)}ms`
	)

	// 11. Reload (scroll out and back in mobile list): new document proof + same stored result draws full server view cleanly.
	await evaluate(browser, `mountFrame()`)
	const reloaded = await settled(browser, base, 10_000)
	const reloadEvents = JSON.parse(await evaluate(browser, `JSON.stringify(window.hostEvents)`))
	check(
		'reload-same-result',
		!reloaded.problem && !reloaded.fallback && reloaded.text.length > 0 && reloadEvents.length === 0,
		`problem=${reloaded.problem || 'none'} fallback=${reloaded.fallback} events=${JSON.stringify(reloadEvents)}`
	)

	// 12. Declined link open on mobile confirmation dialog: shows no error banner.
	const declineMode = await load(browser, base, stashView, 'dark', WIDTHS.narrow, {mobile: true, mode: 'decline-link'})
	await evaluate(
		browser,
		`(() => { const a = document.createElement('a'); a.href = 'https://example.com'; document.getElementById('out').append(a); a.click() })()`,
		declineMode.world
	)
	await sleep(200)
	const problemAfterDecline = await evaluate(
		browser,
		`document.getElementById('problem').textContent`,
		declineMode.world
	)
	const linkAttempts = await evaluate(browser, `window.linkOpenAttempts`)
	check(
		'declined-link',
		linkAttempts >= 1 && !problemAfterDecline,
		`attempts=${linkAttempts} problem=${problemAfterDecline}`
	)
}

await main()
