// Puts the built Ride behind its user unit, and keeps the version before. `node tools/proof/ride.js` from a checkout with `apps/ride` built:
// it copies the build, starts it on a scratch port and opens it like a phone does, then verifies every look in still mode.
// `--home <folder>` and `--unit none` try all of it without touching the live one.
import {execFileSync} from 'node:child_process'
import {cpSync, existsSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join, resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs} from 'node:util'

import {LOOKS} from '../../apps/ride/src/looks/list.ts'

import {openBrowser} from './browser.js'
import {freePort} from './ports.js'
import {start} from './scratch.js'
import {BUILDS} from './servers.js'

const {values} = parseArgs({
	options: {
		back: {default: false, type: 'boolean'},
		home: {type: 'string'},
		port: {default: '24191', type: 'string'},
		unit: {default: 'ride.service', type: 'string'}
	}
})
const installed = join(homedir(), '.local/share/ride')
const live = resolve(values.home ?? installed)
// Without its unit the running app would hand out a page its server does not know.
if (values.unit === 'none' && live === installed)
	throw new Error('Trying it out needs a folder of its own: --home <folder>')
const before = `${live}.old`
const next = `${live}.next`
const aside = `${live}.aside`

async function until(what, seconds, ask) {
	const end = Date.now() + seconds * 1000
	while (Date.now() < end) {
		try {
			if (await ask()) return
		} catch {}
		await sleep(250)
	}
	throw new Error(`${what} never came`)
}

// Starts what stands in a folder, opens it at phone size and waits until the picture renders and choices persist.
async function prove(folder) {
	const port = await freePort()
	const url = `http://127.0.0.1:${port}/`
	const server = start(process.execPath, [join(folder, 'server.js')], {
		cwd: folder,
		env: {...process.env, NODE_ENV: 'production', PORT: String(port)},
		stdio: ['ignore', 'ignore', 'inherit']
	})
	await until('The server', 30, async () => (await fetch(url)).ok)
	const browser = await openBrowser(['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'])
	const faults = []
	browser.listeners.add(({method, params}) => {
		if (method === 'Runtime.exceptionThrown') {
			faults.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
		}
	})
	const read = async expression => (await browser.page('Runtime.evaluate', {expression})).result.value
	const picture = () =>
		until('The picture', 60, () =>
			read(`document.body.classList.contains('on') && !document.body.classList.contains('failed')`)
		)
	await browser.page('Emulation.setDeviceMetricsOverride', {
		deviceScaleFactor: 1,
		height: 678,
		mobile: true,
		width: 382
	})
	await browser.page('Page.navigate', {url})
	await picture()
	// The server remembers a menu choice across reload: one more friend shows the reset button.
	const changed = `document.querySelector('.menu-start') !== null`
	const panel = `document.querySelector('.menu-panel')`
	const gear = `document.querySelector('.menu-corner').click()`
	await until('The other option', 10, () =>
		read(
			`${changed} || (${panel} ? ((slider) => { slider.value = '3'; slider.dispatchEvent(new Event('input', {bubbles: true})) })(document.querySelectorAll('.menu-slider input')[1]) : ${gear})`
		)
	)
	await sleep(1000)
	await browser.page('Page.reload')
	await sleep(1000)
	await picture()
	await until('The choice from before', 20, () => read(`${changed} || (${panel} ? false : ${gear})`))
	await sleep(2500)
	if (faults.length > 0) throw new Error(`The page threw:\n${faults.join('\n')}`)
	// Verify still mode and every look compiles and steps cleanly.
	await browser.page('Emulation.setDeviceMetricsOverride', {deviceScaleFactor: 1, height: 170, mobile: true, width: 96})
	for (const {id, name} of LOOKS) {
		await browser.page('Page.navigate', {url: `${url}?still&play=reader`})
		await until('The still page', 20, () => read(`location.search.includes('still') && window.ride !== undefined`))
		await read(`ride.room.touch({_tag: 'Picked', axis: 'look', variant: '${id}'})`)
		await until(name, 60, () => read('ride.draw()'))
		await until('Doorman fight steps', 20, () => read(`ride.run(1), ride.draw() && ride.room.world.sim.time >= 1`))
		if (faults.length > 0) throw new Error(`${name} cannot be put on:\n${faults.join('\n')}`)
	}
	await browser.close()
	server.kill()
}

async function restart() {
	if (values.unit === 'none') return
	execFileSync('systemctl', ['--user', 'restart', values.unit])
	await until(`Port ${values.port}`, 30, async () => (await fetch(`http://127.0.0.1:${values.port}/`)).ok)
}

function settle() {
	if (!existsSync(aside)) return
	const home = existsSync(live) ? before : live
	rmSync(home, {force: true, recursive: true})
	renameSync(aside, home)
}

function swap(from) {
	if (existsSync(live)) renameSync(live, aside)
	renameSync(from, live)
	settle()
}

settle()

const from = values.back ? before : next
if (!values.back) {
	const build = join(BUILDS, 'ride')
	if (!existsSync(join(build, 'dist/server.js'))) throw new Error('Build it first: vp run build in apps/ride')
	rmSync(next, {force: true, recursive: true})
	for (const part of ['dist', 'package.json']) cpSync(join(build, part), join(next, part), {recursive: true})
	writeFileSync(join(next, 'server.js'), `process.env.HOME = import.meta.dirname\nawait import('./dist/server.js')\n`)
	await prove(next)
}
if (!existsSync(from)) throw new Error('There is no version before')
swap(from)
try {
	await restart()
} catch (error) {
	if (existsSync(before)) {
		swap(before)
		await restart()
	}
	throw error
}
console.log(
	`${live} rides${values.unit === 'none' ? '' : ` on port ${values.port}`}, the version before is in ${before}`
)
process.exit(0)
