// Built servers as every proof starts them: from a copy outside the checkout, which keeps its data beside it, on scratch ports.
import {once} from 'node:events'
import {cpSync, existsSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

import {freePort} from './ports.js'
import {scratchFolder, start} from './scratch.js'

export const BUILDS = resolve(import.meta.dirname, '../../apps')

// Refuses an app that isn't built before anything is copied.
export function copyBuilds(apps, builds, into) {
	const missing = apps.filter(app => !existsSync(join(builds, app, 'dist/server.js')))
	if (missing.length > 0) throw new Error(`Build ${missing.join(', ')} first: no dist/server.js in ${builds}`)
	for (const app of apps) {
		for (const part of ['dist', 'bin', 'package.json']) {
			const source = join(builds, app, part)
			if (existsSync(source)) cpSync(source, join(into, app, part), {recursive: true})
		}
	}
}

// Where an app copied into `home` keeps its data.
export function storeOf(home, app) {
	return join(home, '.deslop', app, 'data.sqlite')
}

// The server of an app copied into `home`, once it answers.
export async function serve(home, app, env = {}) {
	const port = await freePort()
	const child = start(process.execPath, [join(home, app, 'dist/server.js'), '--port', String(port)], {
		cwd: home,
		env: {...process.env, HOME: home, ...env},
		stdio: ['ignore', 'ignore', 'pipe']
	})
	const url = `http://127.0.0.1:${port}`
	let ended = false
	const exit = once(child, 'exit').then(([code]) => {
		ended = true
		return code
	})
	let log = ''
	child.stderr.on('data', chunk => {
		log += chunk
	})
	// How it exits; one that never does is killed, which leaves no code.
	async function stop() {
		child.kill()
		const late = setTimeout(() => child.kill('SIGKILL'), 10_000)
		const code = await exit
		clearTimeout(late)
		return code
	}
	const deadline = Date.now() + 60_000
	while (true) {
		if (ended) throw new Error(`${app} exited:\n${log}`)
		try {
			// A server answers 503 until its layers are up.
			if ((await fetch(`${url}/icon`, {signal: AbortSignal.timeout(5000)})).ok) break
		} catch {}
		if (Date.now() > deadline) {
			await stop()
			throw new Error(`${app} never answered:\n${log}`)
		}
		await sleep(250)
	}
	return {app, port, stop, url}
}

// One app's built server on a store of its own.
export async function startServer(app) {
	const home = scratchFolder(app)
	copyBuilds([app], BUILDS, home)
	return {...(await serve(home, app)), home, store: storeOf(home, app)}
}

// An MCP session with it: `rpc('tools/call', {arguments, name})` answers what the server sent.
export async function openTools(server) {
	let session
	let next = 1
	function send(message) {
		return fetch(`${server.url}/mcp`, {
			body: JSON.stringify({jsonrpc: '2.0', ...message}),
			headers: {
				accept: 'application/json, text/event-stream',
				'content-type': 'application/json',
				...(session ? {'mcp-session-id': session} : {})
			},
			method: 'POST',
			signal: AbortSignal.timeout(90_000)
		})
	}
	async function rpc(method, params) {
		const id = next++
		const response = await send({id, method, params})
		const text = await response.text()
		if (!response.ok) throw new Error(`${server.app} ${method}: HTTP ${response.status} ${text.slice(0, 200)}`)
		session ??= response.headers.get('mcp-session-id') ?? undefined
		const messages = response.headers.get('content-type')?.includes('event-stream')
			? text
					.split('\n')
					.filter(line => line.startsWith('data:'))
					.map(line => JSON.parse(line.slice(5)))
			: [JSON.parse(text)]
		const answer = messages.find(message => message.id === id)
		if (!answer) throw new Error(`${server.app} ${method}: no answer`)
		return answer
	}
	await rpc('initialize', {capabilities: {}, clientInfo: {name: 'proof', version: '1'}, protocolVersion: '2025-11-25'})
	await send({method: 'notifications/initialized'})
	return rpc
}
