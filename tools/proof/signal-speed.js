// What a frame of the built Signal game costs, folded and open: `node tools/proof/signal-speed.js [sky=rain look=ink …]`.
import {parseArgs} from 'node:util'

import {openBrowser} from './browser.js'
import {scratchFolder} from './scratch.js'
import {BUILDS, copyBuilds, serve} from './servers.js'

const SIZES = {desktop: [1512, 982], folded: [382, 678], open: [669, 951]}
const MOST = {calls: 280, triangles: 1300}

const {positionals, values} = parseArgs({allowPositionals: true, options: {before: {type: 'string'}}})
const variants = positionals.map(one => one.split('='))

async function measure(variants, seconds) {
	const wait = ms => new Promise(done => setTimeout(done, ms))
	const gl = document.querySelector('#c').getContext('webgl2')
	const {signal} = window
	for (const [axis, variant] of variants) {
		if (axis in signal.room.world.choice.one) signal.room.touch({_tag: 'Picked', axis, variant})
	}
	while (!signal.draw()) await wait(5)
	// Advance into active combat with Doorman & friends.
	signal.run(4)
	const most = {calls: 0, triangles: 0}
	const now = {calls: 0, triangles: 0}
	const whole = Object.getPrototypeOf(gl)
	const count = (name, corners) => {
		gl[name] = (...args) => {
			now.calls += 1
			now.triangles += corners(args) / 3000
			whole[name].apply(gl, args)
		}
	}
	count('drawArrays', args => args[2])
	count('drawArraysInstanced', args => args[2] * args[3])
	count('drawElements', args => args[1])
	count('drawElementsInstanced', args => args[1] * args[4])
	const scripts = []
	const dot = new Uint8Array(4)
	const waits = []
	for (let n = 0; n < seconds * 60; n++) {
		if (n % 24 > 0) {
			signal.run(1 / 60)
			continue
		}
		await wait(20)
		now.calls = 0
		now.triangles = 0
		const began = performance.now()
		signal.run(1 / 60)
		signal.draw(1 / 60)
		scripts.push(performance.now() - began)
		gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot)
		waits.push(performance.now() - began)
		most.calls = Math.max(most.calls, now.calls)
		most.triangles = Math.max(most.triangles, Math.round(now.triangles))
	}
	const at = (list, share) => Number(list.toSorted((a, b) => a - b)[Math.floor(list.length * share)].toFixed(2))
	return {
		...most,
		script: at(scripts, 0.5),
		'script, slow': at(scripts, 0.95),
		'whole frame': at(waits, 0.5),
		'whole, slow': at(waits, 0.95)
	}
}

async function ask(url, [width, height], dpr) {
	const angle = process.platform === 'darwin' ? 'metal' : 'gl-egl'
	const browser = await openBrowser([
		`--use-angle=${angle}`,
		'--use-gl=angle',
		'--ignore-gpu-blocklist',
		'--enable-gpu'
	])
	try {
		await browser.page('Emulation.setDeviceMetricsOverride', {
			deviceScaleFactor: dpr,
			height,
			mobile: width < 800,
			width
		})
		const loaded = new Promise(done => {
			browser.listeners.add(event => event.method === 'Page.loadEventFired' && done())
		})
		await browser.page('Page.navigate', {url: `${url}/?still&play=reader`})
		await loaded
		const {exceptionDetails, result} = await browser.page('Runtime.evaluate', {
			awaitPromise: true,
			expression: `(async () => {
				while (!window.signal) await new Promise(done => setTimeout(done, 20))
				return (${measure})(${JSON.stringify(variants)}, 10)
			})()`,
			returnByValue: true
		})
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
		return result.value
	} finally {
		await browser.close()
	}
}

const rows = {}
for (const [name, builds] of Object.entries({before: values.before, now: BUILDS})) {
	if (builds === undefined) continue
	const home = scratchFolder(name)
	copyBuilds(['signal'], builds, home)
	const server = await serve(home, 'signal')
	for (const [size, points] of Object.entries(SIZES)) {
		rows[`${size} ${name}`] = await ask(server.url, points, size === 'desktop' ? 2 : 3)
	}
	await server.stop()
}
console.table(rows)
const over = Object.keys(MOST).filter(name => Object.keys(SIZES).some(size => rows[`${size} now`][name] > MOST[name]))
if (over.length > 0) {
	console.error(`Too much for one frame: ${over.join(', ')}`)
	process.exitCode = 1
}
