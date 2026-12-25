// Puts the built Ride behind its user unit, and keeps the version before. `node tools/proof/ride.js` from a checkout with `apps/ride` built:
// it copies the build, starts it on a scratch port and opens it like a phone does, then once in every look. Only when somebody rides there and every look can be put on does it swap the folders, restart `ride.service` and ask it for the page. `--back` returns to the version before.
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
		home: {default: join(homedir(), '.local/share/ride'), type: 'string'},
		port: {default: '24191', type: 'string'},
		unit: {default: 'ride.service', type: 'string'}
	}
})
const live = resolve(values.home)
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

// Starts what stands in a folder, opens it at the size of a phone and waits until the picture is there and the computer rides.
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
	// Alone it rides too, so the server has to remember a choice: the page opened anew offers the way back to today.
	const changed = `document.querySelector('.menu-start') !== null`
	const panel = `document.querySelector('.menu-panel')`
	const gear = `document.querySelector('.menu-corner').click()`
	await until('The other steering', 10, () =>
		read(`${changed} || (${panel} ? document.querySelector('.menu-chip:nth-child(2)').click() : ${gear})`)
	)
	await sleep(1000)
	await browser.page('Page.reload')
	await sleep(1000)
	await picture()
	await until('The choice from before', 20, () => read(`${changed} || (${panel} ? false : ${gear})`))
	// What only fails after a while of riding.
	await sleep(3000)
	if (faults.length > 0) throw new Error(`The page threw:\n${faults.join('\n')}`)
	// A look that does not compile leaves the game in today's look, so only the page's faults tell. Small, or a machine without a graphics chip takes long.
	await browser.page('Emulation.setDeviceMetricsOverride', {deviceScaleFactor: 1, height: 170, mobile: true, width: 96})
	for (const {id, name} of LOOKS) {
		await browser.page('Page.navigate', {url: `${url}?still`})
		await until('The still page', 20, () => read(`location.search === '?still' && window.ride !== undefined`))
		await read(`ride.room.touch({_tag: 'Picked', axis: 'look', variant: '${id}'})`)
		await until(name, 60, () => read('ride.draw()'))
		await until('A giant', 20, () => read(`ride.run(1), ride.draw() && ride.room.world.sight.length > 0`))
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

// What was live becomes the version before, or live again if nothing took its place. Also finishes a run that ended halfway.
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
	// The unit starts server.js in this folder, whatever a version looks like inside. Its home is this folder: a server that is not an installed app may not share theirs.
	writeFileSync(join(next, 'server.js'), `process.env.HOME = import.meta.dirname\nawait import('./dist/server.js')\n`)
	await prove(next)
}
if (!existsSync(from)) throw new Error('There is no version before')
swap(from)
try {
	await restart()
} catch (error) {
	// It rode on the other port but not here: the version before goes on.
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
