// Serves every app's MCP views from its built server on scratch data and captures each in T3's place, in a thread that has stopped: light and dark on the phone, folded and open, and on the web, plus one still of a view that followed the host from dark and wide to light and narrow, and one of each result without a picture.
// Usage, after `vp run build`: node tools/proof/mcp-views.js <out-dir> [app ...]
import {randomBytes} from 'node:crypto'
import {mkdirSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

import {APP_NAMES} from '../../packages/components/src/shared/apps.gen.ts'

import {openBrowser} from './browser.js'
import {openTools, serve, startServer} from './servers.js'

// The user's phone folded and open, and T3's web.
const WIDTHS = {narrow: 390, open: 630, wide: 760}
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

// Scope's own OTLP intake fills its scratch store: a healthy request and a failed one whose failing span is nested, a route that keeps failing now, and one that did this morning.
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
	// Three failures over two minutes are an outage.
	const outage = (name, start) =>
		[0, 2, 4].map(later =>
			span(hex(16), hex(8), '', name, start - later, 900, {status: {code: 2, message: 'Upstream answered 502'}})
		)
	spans.push(...outage('POST /trips/sync', 8))
	// The other apps, each busy in its own way over the day.
	const busy = APP_NAMES.filter(app => app !== 'trips').map((app, at) => ({
		app,
		spans: Array.from({length: 24}, (_, hour) =>
			Array.from({length: (hour * (at + 3) + at) % 9}, (_run, run) =>
				span(hex(16), hex(8), '', 'GET /', hour * 60 + 5 + run, 40)
			)
		).flat()
	}))
	busy[1].spans.push(...outage('POST /ai/keys', 9 * 60))
	return {
		body: {
			resourceSpans: [{app: 'trips', spans}, ...busy].map(each => ({
				resource: {attributes: [{key: 'service.name', value: {stringValue: each.app}}]},
				scopeSpans: [{scope: {name: 'mcp-views'}, spans: each.spans}]
			}))
		},
		failed
	}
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

// `args` calls the real tool on the scratch server, whose result carries its picture; `scratch` writes the app's scratch database first with the rows both read.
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
		args: {},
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
	// The first page of a longer list, and its last.
	{app: 'stash', args: {limit: 2}, name: 'search_notes-page', tool: 'search_notes'},
	{app: 'stash', args: {limit: 2, offset: 2}, name: 'search_notes-last', tool: 'search_notes'},
	{
		app: 'gateway',
		args: {range: '30d'},
		// One app a month long, one that rests between, and a call that named neither its app nor its price.
		scratch: `INSERT INTO ai_calls (owner, at, app, model, provider, costUsd, costUncertain, tokens, tokensUncertain) VALUES ${[
			...Array.from({length: 30}, (_, day) => [
				day,
				"'stash'",
				"'claude-haiku-5-5'",
				day === 9 ? 3.9 : 0.05 + (day % 4) / 20,
				1
			]),
			[0, "'stash'", "'gemini-4-neon'", 0.8, 0],
			...[0, 3, 17, 18].map(day => [day, "'trips'", "'claude-haiku-5-5'", 0.01, 1]),
			[2, 'NULL', 'NULL', 0, 1]
		]
			.map(
				([day, app, model, cost, unsure]) =>
					`('github:0', ${hoursAhead(-24 * day)}, ${app}, ${model}, 'anthropic', ${cost}, ${unsure}, 41000, 0)`
			)
			.join(', ')}`,
		tool: 'read_ai_use'
	}
]

const viewName = view => `${view.app}-${view.name ?? view.tool}`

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
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'"
	]
		.map(part => part.trim())
		.join('; ')
}

const sleep = ms => new Promise(done => setTimeout(done, ms))

// What T3 hands over when a result has no picture: a call that failed, as Claude flattens it; a result from before its picture came with it; and none at all, as in a compacted chat.
const WITHOUT = {
	failed: {content: [{text: 'Storage failed.', type: 'text'}]},
	gone: undefined,
	plain: {content: [{text: '{}', type: 'text'}], structuredContent: {}}
}

// The page T3 would embed the view in: it answers the bridge, refuses every call as it does once a thread has stopped, and draws the host's theme and width, in a frame of 320 px until the view says its height and never under 80 px, nor over 420 on the phone, as T3's. `bare=1` simulates a host that hands over no theme or style variables.
const HOST_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
html{color-scheme:light;background:#fcfcfc}html[data-theme=dark]{color-scheme:dark;background:#0a0a0a}
body{margin:0;padding:16px}iframe{display:block;border:0;width:100%;height:320px}
#frame{overflow:hidden;box-sizing:border-box;border:1px solid #e4e4e7;border-radius:8px}html[data-theme=dark] #frame{border-color:#191919}
</style></head><body><div id="frame"><iframe id="view" sandbox="allow-scripts"></iframe></div><script type="module">
const query = new URLSearchParams(location.search)
const frame = document.getElementById('view')
const data = await fetch('/scenario?' + query).then(response => response.json())
const bare = query.get('bare') === '1'
const host = {theme: query.get('theme'), width: Number(query.get('width'))}
const VARIABLES = ${JSON.stringify(HOST)}
window.heights = []
const context = () => bare ? {} : ({
  theme: host.theme,
  styles: {variables: VARIABLES[host.theme]},
  displayMode: 'inline',
  availableDisplayModes: ['inline'],
  containerDimensions: {width: host.width - 2, maxHeight: 8000},
  platform: 'web',
  locale: 'en-US',
  timeZone: 'Europe/Rome',
  deviceCapabilities: {touch: false, hover: true},
  safeAreaInsets: {top: 0, right: 0, bottom: 0, left: 0}
})
let sent
const draw = () => {
  document.documentElement.dataset.theme = host.theme
  frame.parentElement.style.width = host.width + 'px'
}
const post = message => frame.contentWindow.postMessage({jsonrpc: '2.0', ...message}, '*')
// T3 sends only what changed.
window.setHost = next => {
  Object.assign(host, next)
  draw()
  const now = context(), changed = {}
  for (const key of Object.keys(now)) if (JSON.stringify(now[key]) !== JSON.stringify(sent?.[key])) changed[key] = now[key]
  sent = now
  if (Object.keys(changed).length > 0) post({method: 'ui/notifications/host-context-changed', params: changed})
}
addEventListener('message', event => {
  if (event.source !== frame.contentWindow) return
  const message = event.data
  if (message?.jsonrpc !== '2.0') return
  if (message.method === 'ui/initialize') {
    sent = context()
    return post({id: message.id, result: {protocolVersion: message.params.protocolVersion, hostInfo: {name: 'mcp-views', version: '1'}, hostCapabilities: {openLinks: {}}, hostContext: sent}})
  }
  if (message.method === 'ui/notifications/initialized') {
    post({method: 'ui/notifications/tool-input', params: {arguments: data.arguments}})
    if (data.result) post({method: 'ui/notifications/tool-result', params: data.result})
    return
  }
  if (message.method === 'ui/notifications/size-changed') {
    window.heights.push(message.params.height)
    frame.style.height = Math.min(host.width === ${WIDTHS.wide} ? 2000 : 420, Math.max(80, message.params.height)) + 'px'
    return
  }
  if (message.id !== undefined) post({id: message.id, error: {code: -32000, message: "The app's thread is not running."}})
})
draw()
const policy = '<meta http-equiv="Content-Security-Policy" content="' + data.policy + '">'
frame.srcdoc = data.html.replace('<head>', '<head>' + policy)
</script></body></html>`

// Waits inside the sandboxed view until it has drawn its answer or its failure and its fonts are in.
async function settled(browser, timeout = 60_000) {
	const started = Date.now()
	for (;;) {
		const {frameTree} = await browser.page('Page.getFrameTree')
		const child = frameTree.childFrames?.[0]?.frame
		if (child?.url === 'about:srcdoc') {
			const world = await browser
				.page('Page.createIsolatedWorld', {frameId: child.id, worldName: 'mcp-views'})
				.catch(() => undefined)
			if (world) {
				const {result} = await browser.page('Runtime.evaluate', {
					awaitPromise: true,
					contextId: world.executionContextId,
					expression: `(async () => {
  const out = document.getElementById('out')
  if (out?.getAttribute('aria-busy') !== 'false') return null
  await document.fonts.ready
  return JSON.stringify({problem: out.querySelector('.ui-mcp-told')?.textContent ?? (out.textContent.trim() || out.querySelector('img, svg') ? '' : 'The view drew nothing.'), height: Math.ceil(document.documentElement.getBoundingClientRect().height), fonts: [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family)})
})()`,
					returnByValue: true
				})
				if (result.value) return {...JSON.parse(result.value), world: world.executionContextId}
			}
		}
		if (Date.now() - started > timeout) throw new Error('The view never drew its answer.')
		await sleep(150)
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
		width: width + 32
	})
	// The others are a phone, held in a hand.
	await browser.page('Emulation.setTouchEmulationEnabled', {enabled: width !== WIDTHS.wide})
	// The machine prefers the other scheme, so only the host's theme can make the view match it.
	await browser.page('Emulation.setEmulatedMedia', {
		features: [{name: 'prefers-color-scheme', value: options.bare ? theme : theme === 'dark' ? 'light' : 'dark'}]
	})
	await browser.page('Page.navigate', {
		url: `${base}/host?view=${encodeURIComponent(viewName(view))}&theme=${theme}&width=${width}${options.bare ? '&bare=1' : ''}${options.without ? `&without=${options.without}` : ''}`
	})
	return settled(browser)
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
		// It keeps how the day stood when it started.
		const {home, stop} = servers.get('scope')
		await stop()
		const server = await serve(home, 'scope')
		servers.set('scope', {...server, rpc: await openTools(server)})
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
		const {result} = await server.rpc('tools/call', {arguments: input, name: view.tool})
		scenarios.set(viewName(view), {
			arguments: input,
			html: resource.text,
			policy: contentSecurityPolicy(resource._meta?.ui?.csp),
			result
		})
	}
	const http = createServer((request, response) => {
		const url = new URL(request.url, 'http://localhost')
		if (url.pathname === '/host') return response.writeHead(200, {'content-type': 'text/html'}).end(HOST_PAGE)
		if (url.pathname === '/scenario') {
			const without = url.searchParams.get('without')
			return response
				.writeHead(200, {'content-type': 'application/json'})
				.end(
					JSON.stringify({...scenarios.get(url.searchParams.get('view')), ...(without && {result: WITHOUT[without]})})
				)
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
				const state = await load(browser, base, view, theme, width)
				const heights = await evaluate(browser, `JSON.stringify(window.heights)`)
				const file = join(out, `${viewName(view)}-${size}-${theme}.png`)
				await capture(browser, file, width, await hostHeight(browser))
				report.push({
					file,
					fonts: [...new Set(state.fonts)],
					height: state.height,
					heights: JSON.parse(heights),
					problem:
						state.problem || (width !== WIDTHS.wide && state.height > 420 ? 'It scrolls inside the chat.' : undefined)
				})
				console.log(`${file} (${state.height}px)${state.problem ? `  PROBLEM: ${state.problem}` : ''}`)
			}
		}
	}
	// It shows the same as its `-narrow-light` still, or the view no longer follows T3.
	const file = join(out, `${viewName(views[0])}-followed.png`)
	await load(browser, base, views[0], 'dark', WIDTHS.wide)
	await evaluate(browser, `setHost({theme: 'light', width: ${WIDTHS.narrow}})`)
	await capture(browser, file, WIDTHS.narrow, await hostHeight(browser))
	console.log(file)
	// A bare host that hands over no theme or style variables still draws sensibly.
	const bareFile = join(out, `${viewName(views[0])}-bare-dark.png`)
	await load(browser, base, views[0], 'dark', WIDTHS.wide, {bare: true})
	await capture(browser, bareFile, WIDTHS.wide, await hostHeight(browser))
	console.log(bareFile)
	for (const without of Object.keys(WITHOUT)) {
		const told = await load(browser, base, views[0], 'dark', WIDTHS.narrow, {without})
		const file = join(out, `${viewName(views[0])}-${without}.png`)
		await capture(browser, file, WIDTHS.narrow, await hostHeight(browser))
		console.log(`${file}  ${told.problem}`)
	}
	writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, '\t'))
	process.exit(report.some(shot => shot.problem) ? 1 : 0)
}

await main()
