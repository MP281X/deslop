// One page of a fresh headless browser, over the DevTools protocol. The browser is $CHROME, else Playwright's newest cached headless shell, else Chrome or Chromium.
import {existsSync, readdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

import {scratchFolder, start} from './scratch.js'

function browserPath() {
	if (process.env.CHROME) return process.env.CHROME
	const cache = join(homedir(), '.cache/ms-playwright')
	const shells = (existsSync(cache) ? readdirSync(cache) : [])
		.filter(name => name.startsWith('chromium_headless_shell-'))
		.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
		.map(name => join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))
	const found = [
		...shells,
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/usr/bin/chromium',
		'/usr/bin/google-chrome'
	].find(existsSync)
	if (!found) throw new Error('No browser: run `t3 browser setup` or set CHROME')
	return found
}

// `page` sends a command to the page, and `listeners` hear every event.
export async function openBrowser(flags) {
	const child = start(
		browserPath(),
		[
			'--headless',
			'--remote-debugging-port=0',
			`--user-data-dir=${scratchFolder('browser')}`,
			'--no-first-run',
			'--no-default-browser-check',
			...flags,
			'about:blank'
		],
		{stdio: ['ignore', 'ignore', 'pipe']}
	)
	const url = await new Promise((resolve, reject) => {
		let log = ''
		child.stderr.on('data', chunk => {
			log += chunk
			const found = /DevTools listening on (ws:\/\/\S+)/u.exec(log)
			if (found) resolve(found[1])
		})
		child.once('error', reject)
		child.once('exit', code => reject(new Error(`The browser exited ${code}:\n${log}`)))
	})
	const socket = new WebSocket(url)
	await new Promise((resolve, reject) => {
		socket.addEventListener('open', resolve, {once: true})
		socket.addEventListener('error', reject, {once: true})
	})
	const waiting = new Map()
	const listeners = new Set()
	let next = 0
	socket.addEventListener('message', event => {
		const message = JSON.parse(event.data)
		if (message.id === undefined) {
			for (const listener of listeners) listener(message)
			return
		}
		const {method, reject, resolve} = waiting.get(message.id)
		waiting.delete(message.id)
		if (message.error) reject(new Error(`${method}: ${message.error.message}`))
		else resolve(message.result)
	})
	function send(method, params = {}, sessionId) {
		const id = ++next
		socket.send(JSON.stringify({id, method, params, sessionId}))
		return new Promise((resolve, reject) => waiting.set(id, {method, reject, resolve}))
	}
	const {targetId} = await send('Target.createTarget', {url: 'about:blank'})
	const {sessionId} = await send('Target.attachToTarget', {flatten: true, targetId})
	const page = (method, params) => send(method, params, sessionId)
	await page('Page.enable')
	await page('Runtime.enable')
	return {
		// Resolves once the browser and its helpers are gone, so nothing of it weighs on the next run.
		close() {
			return new Promise(resolve => {
				child.once('exit', resolve)
				send('Browser.close')
			})
		},
		listeners,
		page
	}
}
