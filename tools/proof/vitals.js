// First load, INP and CLS of each app's main web journey, under fixed viewport, CPU and network conditions, on scratch data.
// Usage: node tools/proof/vitals.js [--runs 5] [--viewport 1512x982] [--out results.json] [--shots dir] [--builds dir] [--before dir] [app ...]
//        node tools/proof/vitals.js --keep dir
//        node tools/proof/vitals.js --serve app
// `--serve` starts the app's journey servers on its scratch data and keeps them up until interrupted, for walking it in a browser.
// `--keep` copies this checkout's builds, <app>/{dist,bin,package.json}, into dir, where they aren't yet; `--before dir` compares those with the checkout's (or `--builds dir`) run by run, alternating.
// Build first (`vp run build`, or `deslop-server` in each app). Every run starts from its own copy of the seeded app, drives a fresh headless Chromium with trusted input and reads the page's own PerformanceObserver entries. A journey that fails is in the results, and the command fails.
import {cpSync, existsSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {dirname, join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as sleep} from 'node:timers/promises'

import {openBrowser} from './browser.js'
import {scratchFolder} from './scratch.js'
import {BUILDS, copyBuilds, serve, storeOf} from './servers.js'
import {journeys} from './vitals-journeys.js'

// The conditions every run shares: a mid-range phone's CPU, a remote server's round trip and a fast mobile link.
const CONDITIONS = {cpu: 4, downKbps: 9000, latencyMs: 150, socketMs: 150, upKbps: 3000}

function argsOf(argv) {
	const options = {apps: [], builds: BUILDS, out: undefined, runs: 5, shots: undefined, viewport: [1512, 982]}
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index]
		if (arg === '--runs') options.runs = Number(argv[++index])
		else if (arg === '--out') options.out = argv[++index]
		else if (arg === '--shots') options.shots = argv[++index]
		else if (arg === '--builds') options.builds = argv[++index]
		else if (arg === '--before') options.before = argv[++index]
		else if (arg === '--keep') options.keep = argv[++index]
		else if (arg === '--serve') options.serve = argv[++index]
		else if (arg === '--viewport') options.viewport = argv[++index].split('x').map(Number)
		else options.apps.push(arg)
	}
	if (options.apps.length === 0) options.apps = Object.keys(journeys)
	return options
}

// The page's own observers, installed before any app script runs, and a socket that answers one fixed round trip later.
function collector(socketMs, first) {
	return `(() => {
	const vitals = (window.__vitals = {events: [], first: null, input: 0, shifts: []})
	// When the last press or key went down, which a result's time counts from.
	for (const type of ['pointerdown', 'keydown']) addEventListener(type, event => { vitals.input = event.timeStamp }, true)
	// A target is a CSS selector, an exact label (text, aria-label or title), or \`~text\` for the deepest element containing it.
	vitals.locate = target => {
		const shown = element => element.checkVisibility() && element.getBoundingClientRect().width > 0
		const all = [...document.querySelectorAll('body *')].filter(shown)
		if (target.startsWith('~')) return all.filter(candidate => candidate.textContent.includes(target.slice(1))).at(-1) ?? null
		let element
		try { element = [...document.querySelectorAll(target)].find(shown) } catch {}
		element ??= all.find(candidate => candidate.getAttribute('aria-label') === target || candidate.getAttribute('title') === target)
		element ??= all.filter(candidate => candidate.textContent.trim() === target).at(-1)
		return element ?? null
	}
	// Milliseconds from the last input to the first frame where the target shows (or has gone), or null after the timeout.
	vitals.until = (target, present, timeout) => new Promise(resolve => {
		const from = vitals.input
		const check = now => {
			if ((vitals.locate(target) !== null) === present) return resolve(performance.now() - from)
			if (now - from > timeout) return resolve(null)
			requestAnimationFrame(check)
		}
		check(performance.now())
	})
	// No input yet, so this counts from the navigation: when the first load shows what the journey starts from.
	vitals.until(${JSON.stringify(first)}, true, 30000).then(ms => { vitals.first = ms })
	new PerformanceObserver(list => {
		for (const entry of list.getEntries()) {
			if (entry.interactionId) vitals.events.push({duration: entry.duration, id: entry.interactionId, name: entry.name, start: entry.startTime})
		}
	}).observe({buffered: true, durationThreshold: 16, type: 'event'})
	new PerformanceObserver(list => {
		for (const entry of list.getEntries()) {
			vitals.shifts.push({
				input: entry.hadRecentInput,
				sources: entry.sources.map(source => {
					const node = source.node
					const name = node && node.nodeType === 1 ? node.tagName.toLowerCase() + (node.className && typeof node.className === 'string' ? '.' + node.className.trim().split(/\\s+/).join('.') : '') : String(node && node.nodeName)
					const rect = box => [box.x, box.y, box.width, box.height].map(Math.round)
					return {from: rect(source.previousRect), node: name, to: rect(source.currentRect)}
				}),
				start: entry.startTime,
				value: entry.value
			})
		}
	}).observe({buffered: true, type: 'layout-shift'})
	const Native = WebSocket
	const relayed = new WeakSet()
	window.WebSocket = class extends Native {
		constructor(...args) {
			super(...args)
			this.addEventListener('message', event => {
				if (relayed.has(event)) return
				event.stopImmediatePropagation()
				setTimeout(() => {
					const copy = new MessageEvent('message', {data: event.data, origin: event.origin})
					relayed.add(copy)
					this.dispatchEvent(copy)
				}, ${socketMs})
			})
		}
		send(data) {
			setTimeout(() => {
				if (this.readyState === Native.OPEN) super.send(data)
			}, ${socketMs})
		}
	}
})()`
}

// Worst interaction per run, as INP takes it below 50 interactions.
function inpOf(events) {
	const byId = new Map()
	for (const event of events) byId.set(event.id, Math.max(byId.get(event.id) ?? 0, event.duration))
	return {count: byId.size, inp: Math.max(0, ...byId.values())}
}

// The largest burst of unexpected shifts: windows close after a 1 s gap or at 5 s.
function clsOf(shifts) {
	let worst = 0
	let current = 0
	let first = -Infinity
	let last = -Infinity
	for (const shift of shifts.filter(found => !found.input).toSorted((a, b) => a.start - b.start)) {
		if (shift.start - last > 1000 || shift.start - first > 5000) {
			current = 0
			first = shift.start
		}
		current += shift.value
		last = shift.start
		worst = Math.max(worst, current)
	}
	return worst
}

function percentile(values, p) {
	const sorted = values.toSorted((a, b) => a - b)
	return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
}

// A journey's stand-ins for the host: its commands, such as Deploy's systemctl, as Node scripts on the server's PATH ahead of the host's own, and Docker at a socket of its own.
function toolsEnv(home, server) {
	if (!server.tools) return undefined
	const dir = join(home, `${server.app}-tools`)
	mkdirSync(dir, {recursive: true})
	for (const [name, script] of Object.entries(server.tools(Date.now()))) {
		writeFileSync(join(dir, name), `#!${process.execPath}\n${script}\n`, {mode: 0o755})
	}
	const socket = join(scratchFolder('docker'), 'docker.sock')
	createServer((request, response) => response.end(JSON.stringify(server.docker(request.url))))
		.listen(socket)
		.unref()
	return {DOCKER_HOST: `unix://${socket}`, PATH: `${dir}:${process.env.PATH}`}
}

// A journey's servers, all up and fed; the last is the one the page opens.
async function serveAll(home, journey) {
	const running = []
	for (const server of journey.servers) {
		running.push(await serve(home, server.app, toolsEnv(home, server)))
		await server.ingest?.(running.at(-1).url)
	}
	return running
}

// A copy of each built app under one HOME, its database seeded once its migrations have run and it has stopped.
async function seeded(journey, builds) {
	const home = scratchFolder('seed')
	copyBuilds(
		journey.servers.map(server => server.app),
		builds,
		home
	)
	for (const server of journey.servers) {
		if (!server.seed) continue
		await (await serve(home, server.app, toolsEnv(home, server))).stop()
		const store = storeOf(home, server.app)
		const database = new DatabaseSync(store)
		server.seed(database, Date.now(), dirname(store))
		database.close()
	}
	return home
}

async function runOnce(app, journey, seed, options, run) {
	const home = scratchFolder('run')
	cpSync(seed, home, {recursive: true})
	let browser
	let servers = []
	try {
		servers = await serveAll(home, journey)
		browser = await openBrowser([
			'--disable-background-timer-throttling',
			'--disable-renderer-backgrounding',
			'--font-render-hinting=none'
		])
		const send = browser.page
		const [width, height] = options.viewport
		// What the first load took off the network, as it was sent.
		let received = 0
		browser.listeners.add(message => {
			if (message.method === 'Network.loadingFinished') received += message.params.encodedDataLength
		})
		await send('Network.enable')
		await send('Emulation.setDeviceMetricsOverride', {deviceScaleFactor: 1, height, mobile: false, width})
		await send('Emulation.setCPUThrottlingRate', {rate: CONDITIONS.cpu})
		await send('Network.emulateNetworkConditions', {
			downloadThroughput: (CONDITIONS.downKbps * 1024) / 8,
			latency: CONDITIONS.latencyMs,
			offline: false,
			uploadThroughput: (CONDITIONS.upKbps * 1024) / 8
		})
		await send('Page.addScriptToEvaluateOnNewDocument', {source: collector(CONDITIONS.socketMs, journey.steps[0].wait)})
		const driver = pageDriver(send, options.shots && join(options.shots, `${app}-${run}`))
		await send('Page.navigate', {url: servers.at(-1).url})
		const folded = width < 700
		let loaded
		for (const step of journey.steps.filter(found => found.folded === undefined || found.folded === folded)) {
			await driver.step(step).catch(async error => {
				await driver.capture('failed')
				throw new Error(
					`${app} run ${run}: ${error.message}\n${await driver.evaluate(`[...document.querySelectorAll('button, a, [role], dialog')].filter(e => e.checkVisibility()).map(e => e.tagName + ' ' + (e.getAttribute('aria-label') ?? '') + ' | ' + e.textContent.trim().slice(0, 40)).join('\\n')`)}`
				)
			})
			loaded ??= received
		}
		// Late answers and their shifts land inside the window too.
		await sleep(2500)
		await driver.capture('settled')
		const vitals = await driver.evaluate('window.__vitals')
		return {
			...inpOf(vitals.events),
			cls: clsOf(vitals.shifts),
			first: vitals.first,
			loaded,
			result: driver.results.reduce((sum, ms) => sum + ms, 0),
			shifts: vitals.shifts
		}
	} finally {
		await browser?.close()
		for (const server of servers) await server.stop()
		rmSync(home, {force: true, recursive: true})
	}
}

// Trusted pointer and key input at the target's visible centre, found by CSS selector or by its visible text.
function pageDriver(send, shots) {
	let shot = 0
	const results = []
	async function evaluate(expression) {
		const {exceptionDetails, result} = await send('Runtime.evaluate', {
			awaitPromise: true,
			expression,
			returnByValue: true
		})
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
		return result.value
	}
	function finder(target) {
		return `(() => {
			// A view transition draws snapshots over the page, and what moves is not yet where it was seen, so a press waits until they end, as a person's would.
			if (document.documentElement.matches(':active-view-transition')) return null
			const element = window.__vitals.locate(${JSON.stringify(target)})
			const isMoving = run => run.effect.target.contains(element) && run.effect.getComputedTiming().endTime !== Infinity
			if (!element || document.getAnimations().some(isMoving)) return null
			element.scrollIntoView({block: 'nearest', inline: 'nearest'})
			const box = element.getBoundingClientRect()
			return {x: box.left + box.width / 2, y: box.top + box.height / 2}
		})()`
	}
	async function find(target, timeout = 15000) {
		const start = Date.now()
		while (Date.now() - start < timeout) {
			const point = await evaluate(finder(target)).catch(() => null)
			if (point) return point
			await sleep(100)
		}
		throw new Error(`Not found: ${target}`)
	}
	async function capture(label) {
		if (!shots) return
		mkdirSync(shots, {recursive: true})
		const {data} = await send('Page.captureScreenshot', {format: 'png'})
		writeFileSync(
			join(shots, `${String(++shot).padStart(2, '0')}-${label.replaceAll(/[^\w]+/gu, '_').slice(0, 40)}.png`),
			Buffer.from(data, 'base64')
		)
	}
	async function click(point) {
		await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: point.x, y: point.y})
		await send('Input.dispatchMouseEvent', {
			button: 'left',
			clickCount: 1,
			type: 'mousePressed',
			x: point.x,
			y: point.y
		})
		await send('Input.dispatchMouseEvent', {
			button: 'left',
			clickCount: 1,
			type: 'mouseReleased',
			x: point.x,
			y: point.y
		})
	}
	const DELETE = {code: 'Delete', key: 'Delete', windowsVirtualKeyCode: 46}
	async function step(step) {
		if (step.wait !== undefined) await find(step.wait, step.timeout)
		if (step.click !== undefined) await click(await find(step.click, step.timeout))
		if (step.press === 'Delete') {
			await send('Input.dispatchKeyEvent', {...DELETE, type: 'keyDown'})
			await send('Input.dispatchKeyEvent', {...DELETE, type: 'keyUp'})
		}
		// The time from the step's own input until what it should show appears, or what it removes is gone.
		if (step.until !== undefined || step.gone !== undefined) {
			const target = step.until ?? step.gone
			const elapsed = await evaluate(
				`window.__vitals.until(${JSON.stringify(target)}, ${step.until !== undefined}, ${step.timeout ?? 15000})`
			)
			if (elapsed === null)
				throw new Error(
					`Timed out: ${step.until !== undefined ? 'waiting for' : 'waiting for the removal of'} ${target}`
				)
			if (step.result) results.push(elapsed)
		}
		if (step.idle !== undefined) await sleep(step.idle)
		await capture(step.label ?? step.click ?? step.wait ?? step.press ?? 'step')
	}
	return {capture, evaluate, results, step}
}

// One side's runs as first load, INP, CLS and time to result at the 75th percentile.
function summaryOf(runs) {
	return {
		cls: {
			max: Math.max(...runs.map(run => run.cls)),
			p75: percentile(
				runs.map(run => run.cls),
				75
			)
		},
		inp: {
			p75: percentile(
				runs.map(run => run.inp),
				75
			)
		},
		interactions: runs.map(run => run.count),
		load: {
			bytes: percentile(
				runs.map(run => run.loaded),
				75
			),
			p75: percentile(
				runs.map(run => run.first),
				75
			)
		},
		result: {
			p75: percentile(
				runs.map(run => run.result),
				75
			)
		},
		runs
	}
}

function line(app, side, found) {
	return [
		app,
		side,
		`first load p75 ${Math.round(found.load.p75)} ms, ${Math.round(found.load.bytes / 1000)} KB`,
		`INP p75 ${Math.round(found.inp.p75)} ms`,
		`CLS p75 ${found.cls.p75.toFixed(3)}`,
		`max ${found.cls.max.toFixed(3)}`,
		`result p75 ${Math.round(found.result.p75)} ms`,
		`${found.runs.length} runs`,
		`interactions ${found.interactions.join('/')}`
	].join(' · ')
}

// Each side's builds, seeded once per app; with `--before`, the sides alternate run by run, so a busy machine weighs on both alike.
async function measure(app, journey, sides) {
	const seeds = {}
	const runs = Object.fromEntries(Object.keys(sides).map(side => [side, []]))
	try {
		for (const [side, builds] of Object.entries(sides)) seeds[side] = await seeded(journey, builds)
		for (let run = 0; run < options.runs; run++) {
			for (const side of Object.keys(sides)) {
				runs[side].push(await runOnce(app, journey, seeds[side], options, `${side}-${run}`))
			}
		}
	} finally {
		for (const seed of Object.values(seeds)) rmSync(seed, {force: true, recursive: true})
	}
	return Object.fromEntries(Object.entries(runs).map(([side, found]) => [side, summaryOf(found)]))
}

const options = argsOf(process.argv.slice(2))
if (options.keep) {
	// Keeps this checkout's builds for a later comparison, as `--before` reads them. Never over a kept one, which would leave files of both.
	const kept = options.apps.filter(app => existsSync(join(options.keep, app)))
	if (kept.length > 0) throw new Error(`${options.keep} already holds ${kept.join(', ')}`)
	copyBuilds(options.apps, options.builds, options.keep)
	console.log(options.keep)
	process.exit(0)
}
if (options.serve) {
	const journey = journeys[options.serve]
	if (!journey) throw new Error(`No journey for ${options.serve}`)
	const home = await seeded(journey, options.builds)
	const servers = await serveAll(home, journey)
	console.log(servers.at(-1).url)
	await new Promise(() => {})
}
const sides = options.before ? {before: options.before, after: options.builds} : {after: options.builds}
const results = {}
for (const app of options.apps) {
	const journey = journeys[app]
	if (!journey) throw new Error(`No journey for ${app}`)
	try {
		results[app] = {journey: journey.name, ...(await measure(app, journey, sides))}
		for (const side of Object.keys(sides)) console.log(line(app, side, results[app][side]))
	} catch (error) {
		console.error(error.message)
		results[app] = {error: error.message, journey: journey.name}
	}
}
const summary = {conditions: {...CONDITIONS, viewport: options.viewport}, results}
if (options.out) writeFileSync(options.out, `${JSON.stringify(summary, null, '\t')}\n`)
// A server whose journey never began still runs.
process.exit(Object.values(results).some(found => found.error) ? 1 : 0)
