// Serves every app's MCP views from its built server on scratch data and captures each in T3's place: light and dark at a narrow and a wide host width, plus one clip of a view following the host's theme and width live.
// Usage, after `vp run build`: node tools/proof/mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]
// The servers keep their data in the checkout's `.deslop`, listen on scratch ports (20000–29999) and stop when the run ends. The browser is $CHROME, else Playwright's cached headless shell, else Chrome or Chromium.
import {execFileSync, spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {homedir, tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

import {freePort} from './ports.js'

const root = resolve(import.meta.dirname, '../..')
const WIDTHS = {narrow: 380, wide: 760}
const THEMES = ['light', 'dark']
// T3 paints the reply behind a view's transparent page and lists its tools as `<server>__<tool>`.
const HOST = {
	dark: {
		'--color-background-primary': '#121212',
		'--color-text-primary': '#f2f2f2',
		'--font-mono': 'ui-monospace, monospace'
	},
	light: {
		'--color-background-primary': '#ffffff',
		'--color-text-primary': '#141414',
		'--font-mono': 'ui-monospace, monospace'
	}
}

const hex = bytes => randomBytes(bytes).toString('hex')
const minutesAgo = minutes => BigInt(Date.now() - minutes * 60_000) * 1_000_000n

// Scope's own OTLP intake fills its scratch store: a healthy request and a failed one whose failing span is nested.
function scopeTraces() {
	const ok = hex(16)
	const failed = hex(16)
	const failing = hex(8)
	const span = (traceId, spanId, parentSpanId, name, start, length, extra = {}) => ({
		attributes: [{key: 'http.route', value: {stringValue: name}}],
		endTimeUnixNano: String(minutesAgo(start) + BigInt(length) * 1_000_000n),
		kind: parentSpanId ? 1 : 2,
		name,
		parentSpanId,
		spanId,
		startTimeUnixNano: String(minutesAgo(start)),
		status: {code: 1},
		traceId,
		...extra
	})
	const okRoot = hex(8)
	const failedRoot = hex(8)
	const spans = [
		span(ok, okRoot, '', 'GET /flights', 3, 182),
		span(ok, hex(8), okRoot, 'flights.list', 3, 140),
		span(ok, hex(8), okRoot, 'sql SELECT legs', 3, 38),
		span(failed, failedRoot, '', 'POST /trips/sync', 2, 2410, {status: {code: 2, message: 'Upstream answered 502'}}),
		span(failed, hex(8), failedRoot, 'airline.fetch', 2, 1200),
		span(failed, failing, failedRoot, 'airline.retry', 2, 1100, {status: {code: 2, message: 'Upstream answered 502'}})
	]
	const resource = {attributes: [{key: 'service.name', value: {stringValue: 'trips'}}]}
	const scope = {name: 'mcp-views'}
	const line = (minutes, level, text, ids = {}) => ({
		body: {stringValue: text},
		severityNumber: level === 'ERROR' ? 17 : 9,
		severityText: level,
		timeUnixNano: String(minutesAgo(minutes)),
		...ids
	})
	// A counter of requests by method over the last minutes, one method failing.
	const requests = [
		['trips.sync', 'error', 3],
		['trips.sync', 'ok', 9],
		['flights.list', 'ok', 24]
	]
	return {
		body: {resourceSpans: [{resource, scopeSpans: [{scope, spans}]}]},
		failed,
		failing,
		logs: {
			resourceLogs: [
				{
					resource,
					scopeLogs: [
						{
							logRecords: [
								line(2, 'ERROR', 'Upstream answered 502 after 1 retry', {spanId: failing, traceId: failed}),
								line(2, 'INFO', 'Syncing 3 legs', {spanId: failedRoot, traceId: failed}),
								line(4, 'INFO', 'Flights cache warmed')
							],
							scope
						}
					]
				}
			]
		},
		metrics: {
			resourceMetrics: [
				{
					resource,
					scopeMetrics: [
						{
							metrics: [
								{
									name: 'rpc.requests',
									sum: {
										aggregationTemporality: 2,
										dataPoints: requests.map(([method, outcome, count]) => ({
											asInt: String(count),
											attributes: [
												{key: 'rpc.method', value: {stringValue: method}},
												{key: 'outcome', value: {stringValue: outcome}}
											],
											startTimeUnixNano: String(minutesAgo(30)),
											timeUnixNano: String(minutesAgo(1))
										})),
										isMonotonic: true
									},
									unit: '1'
								}
							],
							scope
						}
					]
				}
			]
		}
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
const seated = (coach, ...seats) =>
	JSON.stringify(
		seats.map((seat, n) => ({boardingPass: false, coach, name: `Scratch ${n}`, seat, status: 'confirmed'}))
	)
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
		title: 'A very long title that has to wrap or truncate when the host gives the reply a phone-sized width',
		url: null
	}
]
const quoted = value => (value === null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`)
const NOTE_IDS = NOTES.map(note => quoted(note.id)).join(', ')

// Each view draws the model's result through its served `<tool>_view`, which mounts the page's own region: `args` calls the real tool on the scratch server, `result` stands in for what the model received, and `scratch` writes the app's scratch database for the captures, such as rows the view reads, and undoes it after.
const VIEWS = [
	{
		app: 'gateway',
		args: {},
		scratch: {
			apply: `INSERT INTO ai_keys (keyId, owner, provider, secret, last4, lastStatus) VALUES ('proof-anthropic', 'github:0', 'anthropic', 'scratch', 'x7Qa', 200), ('proof-opencode', 'github:0', 'opencode', 'scratch', 'k2Lm', 401)`,
			undo: `DELETE FROM ai_keys WHERE keyId LIKE 'proof-%'`
		},
		tool: 'list_ai_keys'
	},
	{app: 'deploy', args: {}, tool: 'list_apps'},
	{app: 'deploy', args: {series: true}, tool: 'read_resource_history'},
	{app: 'scope', args: {}, tool: 'check_apps'},
	{app: 'scope', args: {}, tool: 'list_operations'},
	{app: 'scope', args: {}, tool: 'search_traces'},
	{app: 'scope', args: seed => ({id: seed.failed}), tool: 'show_trace'},
	{app: 'scope', args: seed => ({id: seed.failed, spanId: seed.failing}), name: 'show_trace-span', tool: 'show_trace'},
	{app: 'scope', args: {}, tool: 'search_logs'},
	{app: 'scope', args: {app: 'trips', name: 'rpc.requests', range: '1h'}, tool: 'query_metric'},
	{
		app: 'trips',
		args: {},
		scratch: {
			apply: `INSERT INTO flights (id, airline, airlineCode, number, "from", "to", departs, arrives, live, travellers, mode) VALUES ('${SCRATCH_LEGS[0]}', 'Trenitalia', 'FR', '9737', ${quoted(PLACES.milan)}, ${quoted(PLACES.verona)}, ${hoursAhead(0.1)}, ${hoursAhead(1.3)}, ${quoted(report({arrivalEstimated: hoursAhead(1.5), departureEstimated: hoursAhead(0.3), departureGate: '9', previousGate: '7'}))}, ${quoted(seated('8', '7B', '7C'))}, 'train'), ('${SCRATCH_LEGS[1]}', 'Trenitalia', 'RV', '3522', ${quoted(PLACES.verona)}, ${quoted(PLACES.udine)}, ${hoursAhead(1.65)}, ${hoursAhead(3.6)}, ${quoted(report({departureGate: '2'}))}, ${quoted(seated('4', '12A', '12B'))}, 'train')`,
			undo: `DELETE FROM flights WHERE id IN (${SCRATCH_LEGS.map(quoted)})`
		},
		tool: 'show_itinerary'
	},
	{
		app: 'stash',
		// The first page of a longer list, so the view says how many of how many.
		result: {notes: NOTES, total: 42},
		scratch: {
			apply: [
				`INSERT INTO notes (id, createdAt, requester, source, status, title, summary, text, url, issue) VALUES ${NOTES.map(
					note =>
						`(${quoted(note.id)}, ${Date.parse(note.saved)}, 'scratch', 'Website', ${quoted(note.status)}, ${quoted(note.title)}, ${quoted(note.summary)}, '', ${quoted(note.url)}, ${note.status === 'failed' ? quoted('The link answered with status 403.') : 'NULL'})`
				).join(', ')}`,
				`INSERT OR IGNORE INTO tags (name) VALUES ('design'), ('color'), ('web')`,
				`INSERT INTO note_tags (noteId, tag, position) VALUES (${quoted(uuid(1))}, 'design', 0), (${quoted(uuid(1))}, 'color', 1), (${quoted(uuid(3))}, 'web', 0)`
			].join(';\n'),
			undo: `DELETE FROM note_tags WHERE noteId IN (${NOTE_IDS}); DELETE FROM notes WHERE id IN (${NOTE_IDS})`
		},
		tool: 'search_notes'
	},
	// Titles and counts only: no page or cover reaches the capture.
	{
		app: 'opm',
		result: {
			series: [
				{
					latest: {
						number: 1172,
						page: 0,
						pages: 17,
						posted: '2026-12-15T12:00:00Z',
						reading: 'unread',
						series: 'manga',
						title: 'Chapter 1172'
					},
					name: 'Manga',
					newer: 2,
					resume: {
						number: 1171,
						page: 6,
						pages: 19,
						posted: '2026-12-08T12:00:00Z',
						reading: 'reading',
						series: 'manga',
						title: 'Chapter 1171'
					},
					series: 'manga'
				},
				{
					latest: {
						number: 214,
						page: 31,
						pages: 31,
						posted: '2026-12-02T12:00:00Z',
						reading: 'read',
						series: 'webcomic',
						title: 'Chapter 214'
					},
					name: 'Webcomic',
					newer: 0,
					series: 'webcomic'
				}
			]
		},
		tool: 'latest_chapters'
	},
	{app: 'portfolio', args: {}, tool: 'show_profile'},
	{app: 'gateway', args: {}, tool: 'list_ai_keys'}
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

// One app's built server and an MCP session with it.
async function startApp(app, extra = []) {
	const port = await freePort()
	const child = spawn(
		process.execPath,
		[join(root, 'apps', app, 'dist', 'server.js'), '--port', String(port), ...extra],
		{cwd: root, stdio: ['ignore', 'ignore', 'pipe']}
	)
	let log = ''
	child.stderr.on('data', chunk => {
		log += chunk
	})
	const url = `http://127.0.0.1:${port}/mcp`
	let session
	let next = 1
	async function rpc(method, params) {
		const id = next++
		const response = await fetch(url, {
			body: JSON.stringify({id, jsonrpc: '2.0', method, params}),
			headers: {
				accept: 'application/json, text/event-stream',
				'content-type': 'application/json',
				...(session ? {'mcp-session-id': session} : {})
			},
			method: 'POST',
			signal: AbortSignal.timeout(90_000)
		})
		const text = await response.text()
		if (!response.ok) throw new Error(`${app} ${method}: HTTP ${response.status} ${text.slice(0, 200)}`)
		session ??= response.headers.get('mcp-session-id') ?? undefined
		const messages = response.headers.get('content-type')?.includes('event-stream')
			? text
					.split('\n')
					.filter(line => line.startsWith('data:'))
					.map(line => JSON.parse(line.slice(5)))
			: [JSON.parse(text)]
		const answer = messages.find(message => message.id === id)
		if (!answer) throw new Error(`${app} ${method}: no answer`)
		return answer
	}
	// A server answers 503 until its layers are up.
	for (let attempt = 0; ; attempt++) {
		if (child.exitCode !== null) throw new Error(`${app} exited:\n${log}`)
		try {
			const answer = await rpc('initialize', {
				capabilities: {},
				clientInfo: {name: 'mcp-views', version: '1'},
				protocolVersion: '2025-11-25'
			})
			if (answer.result) break
		} catch (error) {
			if (attempt > 240) throw new Error(`${app} never answered: ${error.message}\n${log}`)
		}
		await sleep(250)
	}
	await fetch(url, {
		body: JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
		headers: {
			accept: 'application/json, text/event-stream',
			'content-type': 'application/json',
			'mcp-session-id': session
		},
		method: 'POST'
	})
	return {child, port, rpc}
}

// The browser: $CHROME, Playwright's newest cached headless shell, or a Chrome on this machine.
function browserPath() {
	if (process.env.CHROME) return process.env.CHROME
	const cache = join(homedir(), '.cache', 'ms-playwright')
	const shells = existsSync(cache)
		? readdirSync(cache)
				.filter(name => name.startsWith('chromium_headless_shell-'))
				.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
				.flatMap(name => {
					const dir = join(cache, name)
					return readdirSync(dir)
						.filter(sub => sub.startsWith('chrome-headless-shell'))
						.map(sub => join(dir, sub, 'chrome-headless-shell'))
				})
		: []
	const candidates = [
		...shells,
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/usr/bin/chromium',
		'/usr/bin/google-chrome'
	]
	const found = candidates.find(existsSync)
	if (!found) throw new Error('No browser: set CHROME to a Chrome or headless shell binary.')
	return found
}

// A Chrome DevTools Protocol session with one page.
async function openBrowser(profile) {
	const child = spawn(
		browserPath(),
		[
			'--headless',
			'--remote-debugging-port=0',
			`--user-data-dir=${profile}`,
			'--no-first-run',
			'--hide-scrollbars',
			'--force-color-profile=srgb',
			'about:blank'
		],
		{stdio: ['ignore', 'ignore', 'pipe']}
	)
	const endpoint = await new Promise((done, fail) => {
		let log = ''
		child.stderr.on('data', chunk => {
			log += chunk
			const match = /DevTools listening on (ws:\/\/\S+)/u.exec(log)
			if (match) done(match[1])
		})
		child.once('exit', () => fail(new Error(`The browser exited:\n${log}`)))
	})
	const socket = new WebSocket(endpoint)
	await new Promise((done, fail) => {
		socket.onopen = done
		socket.onerror = fail
	})
	let next = 1
	const pending = new Map()
	socket.onmessage = event => {
		const message = JSON.parse(event.data)
		const call = pending.get(message.id)
		if (!call) return
		pending.delete(message.id)
		if (message.error) call.fail(new Error(message.error.message))
		else call.done(message.result)
	}
	const send = (method, params = {}, sessionId) =>
		new Promise((done, fail) => {
			const id = next++
			pending.set(id, {done, fail})
			socket.send(JSON.stringify({id, method, params, sessionId}))
		})
	const {targetId} = await send('Target.createTarget', {url: 'about:blank'})
	const {sessionId} = await send('Target.attachToTarget', {flatten: true, targetId})
	const page = (method, params) => send(method, params, sessionId)
	await page('Page.enable')
	await page('Runtime.enable')
	return {
		close() {
			socket.close()
			child.kill()
		},
		page
	}
}

// The page T3 would embed the view in: it answers the bridge, proxies the view's tool calls to its server and draws the host's theme and width.
const HOST_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
html{color-scheme:light;background:#ffffff}html[data-theme=dark]{color-scheme:dark;background:#121212}
body{margin:0;padding:16px}iframe{display:block;border:0;height:40px}
</style></head><body><iframe id="view" sandbox="allow-scripts"></iframe><script type="module">
const query = new URLSearchParams(location.search)
const frame = document.getElementById('view')
const data = await fetch('/scenario?' + query).then(response => response.json())
const host = {theme: query.get('theme'), width: Number(query.get('width'))}
const VARIABLES = ${JSON.stringify(HOST)}
const context = () => ({
  theme: host.theme,
  styles: {variables: VARIABLES[host.theme]},
  displayMode: 'inline',
  availableDisplayModes: ['inline'],
  containerDimensions: {width: host.width, maxHeight: 8000},
  platform: 'web',
  locale: 'en-US',
  timeZone: 'Europe/Rome',
  deviceCapabilities: {touch: false, hover: true},
  safeAreaInsets: {top: 0, right: 0, bottom: 0, left: 0},
  toolInfo: {tool: {name: data.app + '__' + data.tool}}
})
let sent
const draw = () => {
  document.documentElement.dataset.theme = host.theme
  frame.style.width = host.width + 'px'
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
addEventListener('message', async event => {
  if (event.source !== frame.contentWindow) return
  const message = event.data
  if (message?.jsonrpc !== '2.0') return
  if (message.method === 'ui/initialize') {
    sent = context()
    return post({id: message.id, result: {protocolVersion: message.params.protocolVersion, hostInfo: {name: 'mcp-views', version: '1'}, hostCapabilities: {openLinks: {}, serverTools: {}}, hostContext: sent}})
  }
  if (message.method === 'ui/notifications/initialized') {
    post({method: 'ui/notifications/tool-input', params: {arguments: data.arguments}})
    return post({method: 'ui/notifications/tool-result', params: data.result})
  }
  if (message.method === 'ui/notifications/size-changed') {
    frame.style.height = message.params.height + 'px'
    return
  }
  if (message.method === 'tools/call') {
    const name = message.params.name.replace(data.app + '__', '')
    const answer = await fetch('/call', {method: 'POST', body: JSON.stringify({app: data.app, name, arguments: message.params.arguments})}).then(response => response.json())
    return post(answer.error ? {id: message.id, error: answer.error} : {id: message.id, result: answer.result})
  }
  if (message.id !== undefined) post({id: message.id, result: {}})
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
  const out = document.getElementById('out'), problem = document.getElementById('problem')
  if (!out || (out.getAttribute('aria-busy') !== 'false' && !problem.textContent)) return null
  await document.fonts.ready
  return JSON.stringify({problem: problem.textContent || (out.textContent.trim() ? '' : 'The view drew nothing.'), height: Math.ceil(document.documentElement.getBoundingClientRect().height), fonts: [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family)})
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

async function load(browser, base, view, theme, width) {
	await browser.page('Emulation.setDeviceMetricsOverride', {
		deviceScaleFactor: 2,
		height: 900,
		mobile: false,
		width: width + 32
	})
	// The machine prefers the other scheme, so only the host's theme can make the view match it.
	await browser.page('Emulation.setEmulatedMedia', {
		features: [{name: 'prefers-color-scheme', value: theme === 'dark' ? 'light' : 'dark'}]
	})
	await browser.page('Page.navigate', {
		url: `${base}/host?view=${encodeURIComponent(viewName(view))}&theme=${theme}&width=${width}`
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

// The clip: the view drawn once, then the host switches theme and width under it.
async function clip(browser, base, view, out) {
	const frames = mkdtempSync(join(tmpdir(), 'mcp-views-'))
	try {
		await load(browser, base, view, 'dark', WIDTHS.wide)
		// The clip is as tall as the view at its narrowest, where it wraps the most.
		await evaluate(browser, `setHost({width: ${WIDTHS.narrow}})`)
		const height = Math.max(await hostHeight(browser), 120)
		await evaluate(browser, `setHost({width: ${WIDTHS.wide}})`)
		await hostHeight(browser)
		const steps = [{theme: 'light'}, {width: WIDTHS.narrow}, {theme: 'dark'}, {width: WIDTHS.wide}]
		const list = []
		let index = 0
		const record = async ms => {
			const until = Date.now() + ms
			while (Date.now() < until) {
				const at = Date.now()
				const {data} = await browser.page('Page.captureScreenshot', {
					clip: {height: height + (height % 2), scale: 1, width: WIDTHS.wide + 32, x: 0, y: 0},
					format: 'png'
				})
				const name = `frame-${String(index++).padStart(4, '0')}.png`
				writeFileSync(join(frames, name), Buffer.from(data, 'base64'))
				list.push({at, name})
			}
		}
		await record(1200)
		for (const step of steps) {
			await evaluate(browser, `setHost(${JSON.stringify(step)})`)
			await record(1400)
		}
		const lines = list.flatMap((frame, i) => [
			`file '${frame.name}'`,
			`duration ${(((list[i + 1]?.at ?? frame.at + 100) - frame.at) / 1000).toFixed(3)}`
		])
		writeFileSync(join(frames, 'list.txt'), [...lines, `file '${list.at(-1).name}'`].join('\n'))
		const ffmpeg = join(frames, 'ffmpeg')
		execFileSync('zstd', ['-dq', join(root, 'apps/stash/src/media/ffmpeg.zst'), '-o', ffmpeg])
		chmodSync(ffmpeg, 0o700)
		execFileSync(
			ffmpeg,
			[
				'-y',
				'-loglevel',
				'error',
				'-f',
				'concat',
				'-safe',
				'0',
				'-i',
				'list.txt',
				'-vf',
				'fps=30,format=yuv420p',
				'-c:v',
				'libx264',
				'-crf',
				'20',
				resolve(out)
			],
			{cwd: frames}
		)
	} finally {
		rmSync(frames, {force: true, recursive: true})
	}
}

async function main() {
	const args = process.argv.slice(2)
	const clipAt = args.indexOf('--clip')
	const clipName = clipAt === -1 ? 'scope/show_trace' : args.splice(clipAt, 2)[1]
	const [out, ...only] = args
	if (!out) throw new Error('Usage: node mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]')
	mkdirSync(out, {recursive: true})
	const views = VIEWS.filter(view => only.length === 0 || only.includes(view.app))
	const apps = [...new Set(views.map(view => view.app))]
	const servers = new Map()
	const profile = mkdtempSync(join(tmpdir(), 'mcp-views-browser-'))
	let browser
	let http
	// The scratch rows the views write, taken out however the run ends, an interrupt included.
	let written = []
	const mend = () => {
		for (const each of written) {
			each.database.exec(each.undo)
			each.database.close()
		}
		written = []
	}
	const stop = () => {
		mend()
		browser?.close()
		http?.close()
		for (const server of servers.values()) server.child.kill()
		rmSync(profile, {force: true, recursive: true})
	}
	process.once('SIGINT', () => {
		stop()
		process.exit(130)
	})
	try {
		for (const app of apps) {
			servers.set(app, await startApp(app))
			console.log(`${app} serving on ${servers.get(app).port}`)
		}
		let seed = {}
		if (servers.has('scope')) {
			const traces = scopeTraces()
			for (const [path, body] of [
				['traces', traces.body],
				['logs', traces.logs],
				['metrics', traces.metrics]
			]) {
				const response = await fetch(`http://127.0.0.1:${servers.get('scope').port}/v1/${path}`, {
					body: JSON.stringify(body),
					headers: {'content-type': 'application/json'},
					method: 'POST'
				})
				if (!response.ok) throw new Error(`Scope refused the ${path}: ${response.status}`)
			}
			seed = traces
			// The intake writes in batches.
			for (let attempt = 0; attempt < 40; attempt++) {
				const answer = await servers.get('scope').rpc('tools/call', {arguments: {id: seed.failed}, name: 'show_trace'})
				if (!answer.result?.isError) break
				await sleep(500)
			}
		}
		// Each view's scratch rows land before any tool reads them, so a real tool's answer and its view agree.
		for (const view of views.filter(each => each.scratch)) {
			const database = new DatabaseSync(join(root, '.deslop', view.app, 'data.sqlite'))
			written.push({database, undo: view.scratch.undo})
			// Rows an earlier run left behind are cleared first, so the write applies again.
			database.exec(view.scratch.undo)
			database.exec(view.scratch.apply)
		}
		const scenarios = new Map()
		for (const view of views) {
			const server = servers.get(view.app)
			const listed = (await server.rpc('tools/list', {})).result.tools.find(tool => tool.name === view.tool)
			if (!listed) throw new Error(`${view.app} lists no ${view.tool}`)
			const uri = listed._meta.ui.resourceUri
			const resource = (await server.rpc('resources/read', {uri})).result.contents[0]
			const input = typeof view.args === 'function' ? view.args(seed) : (view.args ?? {})
			const result = view.result
				? {content: [{text: JSON.stringify(view.result), type: 'text'}], isError: false, structuredContent: view.result}
				: (await server.rpc('tools/call', {arguments: input, name: view.tool})).result
			scenarios.set(viewName(view), {
				app: view.app,
				arguments: input,
				html: resource.text,
				policy: contentSecurityPolicy(resource._meta?.ui?.csp),
				result,
				tool: view.tool
			})
		}
		http = createServer(async (request, response) => {
			const url = new URL(request.url, 'http://localhost')
			if (url.pathname === '/host') return response.writeHead(200, {'content-type': 'text/html'}).end(HOST_PAGE)
			if (url.pathname === '/scenario') {
				return response
					.writeHead(200, {'content-type': 'application/json'})
					.end(JSON.stringify(scenarios.get(url.searchParams.get('view'))))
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
		browser = await openBrowser(profile)
		const report = []
		for (const view of views) {
			for (const theme of THEMES) {
				for (const [size, width] of Object.entries(WIDTHS)) {
					const state = await load(browser, base, view, theme, width)
					const file = join(out, `${viewName(view)}-${size}-${theme}.png`)
					await capture(browser, file, width, await hostHeight(browser))
					report.push({file, fonts: [...new Set(state.fonts)], problem: state.problem || undefined})
					console.log(`${file}${state.problem ? `  PROBLEM: ${state.problem}` : ''}`)
				}
			}
		}
		const [clipApp, clipTool] = clipName.split('/')
		const clipView = views.find(view => view.app === clipApp && (view.name ?? view.tool) === clipTool)
		if (clipView) {
			const file = join(out, `${viewName(clipView)}-live.mp4`)
			await clip(browser, base, clipView, file)
			console.log(file)
		}
		writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, '\t'))
	} finally {
		stop()
	}
}

await main()
