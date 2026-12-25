// What a frame of the built Ride costs, in its heaviest quarter of a minute: `node tools/proof/ride-speed.js [look=eclipse giants=antlers …]`, each a variant to play with instead of today's.
// The same ride every time, folded and open, at three dots a point. `--before <folder>`, another checkout's `apps`, stands next to it. It fails when a frame has more triangles or calls than the README allows.
import {parseArgs} from 'node:util'

import {openBrowser} from './browser.js'
import {scratchFolder} from './scratch.js'
import {BUILDS, copyBuilds, serve} from './servers.js'

const SIZES = {folded: [382, 678], open: [669, 951]}
const MOST = {calls: 160, triangles: 800}

const {positionals, values} = parseArgs({allowPositionals: true, options: {before: {type: 'string'}}})
const variants = positionals.map(one => one.split('='))

// Runs in the page: rides on for so many seconds and tells what the frames cost.
async function measure(variants, seconds) {
	const wait = ms => new Promise(done => setTimeout(done, ms))
	const gl = document.querySelector('canvas').getContext('webgl2')
	const {ride} = window
	// Before the first picture a look is made in a second or two.
	for (const [axis, variant] of variants) {
		if (axis in ride.room.world.choice.one) ride.room.touch({_tag: 'Picked', axis, variant})
		else {
			const others = ride.room.world.choice.several[axis].filter(other => other !== variant)
			ride.room.touch({_tag: 'Turned', axis, isOn: true, variant})
			for (const other of others) ride.room.touch({_tag: 'Turned', axis, isOn: false, variant: other})
		}
	}
	while (!ride.draw()) await wait(5)
	// Giants come over the network, and other land and giants begin further on.
	for (let n = 0; n < 60; n++) {
		ride.draw(1 / 60)
		await wait(10)
	}
	if (variants.length > 0) ride.run(12)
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
		// A few a second are enough to meet the heaviest.
		if (n % 24 > 0) {
			ride.run(1 / 60)
			continue
		}
		// Time for the next giant to come.
		await wait(20)
		now.calls = 0
		now.triangles = 0
		const began = performance.now()
		ride.run(1 / 60)
		ride.draw(1 / 60)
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

async function ask(url, [width, height]) {
	const angle = process.platform === 'darwin' ? 'metal' : 'gl-egl'
	const browser = await openBrowser([
		`--use-angle=${angle}`,
		'--use-gl=angle',
		'--ignore-gpu-blocklist',
		'--enable-gpu'
	])
	try {
		await browser.page('Emulation.setDeviceMetricsOverride', {deviceScaleFactor: 3, height, mobile: true, width})
		const loaded = new Promise(done => {
			browser.listeners.add(event => event.method === 'Page.loadEventFired' && done())
		})
		await browser.page('Page.navigate', {url: `${url}/?still`})
		await loaded
		const {exceptionDetails, result} = await browser.page('Runtime.evaluate', {
			awaitPromise: true,
			expression: `(async () => {
				while (!window.ride) await new Promise(done => setTimeout(done, 20))
				return (${measure})(${JSON.stringify(variants)}, 15)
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
	copyBuilds(['ride'], builds, home)
	const server = await serve(home, 'ride')
	for (const [size, points] of Object.entries(SIZES)) rows[`${size} ${name}`] = await ask(server.url, points)
	await server.stop()
}
console.table(rows)
const over = Object.keys(MOST).filter(name => Object.keys(SIZES).some(size => rows[`${size} now`][name] > MOST[name]))
if (over.length > 0) {
	console.error(`Too much for one frame: ${over.join(', ')}`)
	process.exitCode = 1
}
