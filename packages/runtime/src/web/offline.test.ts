// oxlint-disable-next-line @deslop/lint/test-boundaries -- the worker is generated JavaScript: running it is the only way to test the code that ships
import {runInNewContext} from 'node:vm'

import {assert, it} from '@effect/vitest'

import {Effect} from 'effect'

import {offlineWorker} from './offline.ts'

// The part of a browser the worker needs, in plain JavaScript like the worker: caches are listed in the order they were made. Each letter of `deploys` is a release installed and activated in turn, one marked `?` with a connection that breaks half way and one marked `!` with a full disk; the answer is what is kept after each, with `-` when the active release, offline, cannot open its own page while the next is written or after, or a file of a release that is kept.
const BROWSER = `(async () => {
	const stored = new Map()
	const disk = {full: false}
	let ids = 0
	const crypto = {randomUUID: () => String(++ids)}
	const caches = {
		delete: async name => stored.delete(name),
		keys: async () => [...stored.keys()],
		match: async (path, {cacheName} = {}) => [...stored]
			.filter(([name]) => cacheName === undefined || name === cacheName)
			.map(([, files]) => files.get(path))
			.find(file => file),
		open: async name => {
			if (!stored.has(name)) stored.set(name, new Map())
			await open('/', 'navigate')
			return {put: async (path, response) => {
				if (disk.full) throw new TypeError('The disk is full')
				stored.get(name).set(path, response)
			}}
		}
	}
	const kept = []
	let active
	let whole
	const open = (path, mode) => active && new Promise(resolve => active.fetch({
		request: {method: 'GET', mode, url: 'https://app.test' + path},
		respondWith: answered => answered.catch(() => undefined).then(response => {
			whole &&= response !== undefined && (mode !== 'navigate' || response.deploy === active.deploy)
			resolve()
		})
	}))
	for (const [deploy, trouble] of deploys.split(' ')) {
		disk.full = trouble === '!'
		whole = true
		const listeners = {}
		const self = {
			addEventListener: (type, listener) => { listeners[type] = listener },
			clients: {claim: async () => {}},
			location: {href: 'https://app.test/worker.js?route=/', origin: 'https://app.test'},
			skipWaiting: async () => {}
		}
		const run = type => new Promise((resolve, reject) => listeners[type]({waitUntil: done => done.then(resolve, reject)}))
		class Request {}
		const fetch = async request => {
			if (!(request instanceof Request)) throw new TypeError('Offline')
			return {clone: () => ({blob: async () => {
				if (trouble === '?') throw new TypeError('The connection was lost')
			}}), deploy, ok: true}
		}
		new Function('self', 'caches', 'fetch', 'Request', 'Response', 'crypto', workerFor(deploy))(
			self, caches, fetch, Request, {error: () => undefined}, crypto
		)
		await run('install').then(() => run('activate')).then(() => { active = {...listeners, deploy} }, () => {})
		await open('/', 'navigate')
		const files = [...stored.values()].flatMap(paths => [...paths.keys()])
		await Promise.all(files.filter(path => path !== '/index.html').map(path => open(path)))
		kept.push([...stored].map(([name, files]) => /deslop-static-([A-Z])/.exec(name)[1] + files.size).join(' ') + (whole ? '' : ' -'))
	}
	return JSON.stringify(kept)
})().catch(String).then(answer)`

function keptAfter(deploys: string) {
	return Effect.callback<string>(resume => {
		runInNewContext(BROWSER, {
			URL,
			answer: (kept: string) => {
				resume(Effect.succeed(kept))
			},
			deploys,
			workerFor: (version: string) => offlineWorker(version, ['/index.html', `/assets/${version}.js`])
		})
	})
}

it.effect(
	'keeps the release before the active one, the one that came back after a rollback included',
	Effect.fnUntraced(function* () {
		assert.strictEqual(yield* keptAfter('A B C'), '["A2","A2 B2","B2 C2"]')
		assert.strictEqual(yield* keptAfter('A B A C'), '["A2","A2 B2","B2 A2","A2 C2"]')
		assert.strictEqual(
			yield* keptAfter('A B A B A C A C A D'),
			'["A2","A2 B2","B2 A2","A2 B2","B2 A2","A2 C2","C2 A2","A2 C2","C2 A2","A2 D2"]'
		)
	})
)

it.effect(
	'leaves every kept release alone when a new one cannot be fetched or stored whole',
	Effect.fnUntraced(function* () {
		assert.strictEqual(yield* keptAfter('A B C? A? C'), '["A2","A2 B2","A2 B2","A2 B2","B2 C2"]')
		assert.strictEqual(yield* keptAfter('A B C! D'), '["A2","A2 B2","A2 B2","B2 D2"]')
		assert.strictEqual(yield* keptAfter('A B A! C'), '["A2","A2 B2","A2 B2","B2 C2"]')
	})
)

it.effect(
	'a release whose worker alone changed keeps its page and the release before it, stored whole or not',
	Effect.fnUntraced(function* () {
		assert.strictEqual(yield* keptAfter('A B B! C'), '["A2","A2 B2","A2 B2","B2 C2"]')
		assert.strictEqual(yield* keptAfter('A B B C'), '["A2","A2 B2","A2 B2","B2 C2"]')
	})
)
