// oxlint-disable-next-line @deslop/lint/test-boundaries -- the worker is generated JavaScript: running it is the only way to test the code that ships
import {runInNewContext} from 'node:vm'

import {assert, it} from '@effect/vitest'

import {Effect} from 'effect'

import {offlineWorker} from './offline.ts'

// The part of a browser the worker needs, in plain JavaScript like the worker: caches are listed in the order they were made. Each letter of `deploys` is a release installed and activated in turn, a small one with a connection that breaks half way; the answer is what is kept after each.
const BROWSER = `(async () => {
	const stored = new Map()
	const caches = {
		delete: async name => stored.delete(name),
		keys: async () => [...stored.keys()],
		open: async name => {
			if (!stored.has(name)) stored.set(name, new Map())
			return {put: async (path, response) => { stored.get(name).set(path, response) }}
		}
	}
	const kept = []
	for (const deploy of deploys) {
		const listeners = {}
		const self = {
			addEventListener: (type, listener) => { listeners[type] = listener },
			clients: {claim: async () => {}},
			location: {href: 'https://app.test/worker.js'},
			skipWaiting: async () => {}
		}
		const run = type => new Promise((resolve, reject) => listeners[type]({waitUntil: done => done.then(resolve, reject)}))
		new Function('self', 'caches', 'fetch', 'Request', workerFor(deploy.toUpperCase()))(
			self, caches, async () => ({clone: () => ({blob: async () => {
				if (deploy !== deploy.toUpperCase()) throw new TypeError('The connection was lost')
			}}), ok: true}), class {}
		)
		await run('install').then(() => run('activate'), () => {})
		kept.push([...stored].map(([name, files]) => name.slice(-1) + files.size).join(' '))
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
			workerFor: (version: string) => offlineWorker(version, ['/index.html', '/assets/a.js'])
		})
	})
}

it.effect(
	'keeps the release before the active one, the one that came back after a rollback included',
	Effect.fnUntraced(function* () {
		assert.strictEqual(yield* keptAfter('ABC'), '["A2","A2 B2","B2 C2"]')
		assert.strictEqual(yield* keptAfter('ABAC'), '["A2","A2 B2","B2 A2","A2 C2"]')
		assert.strictEqual(
			yield* keptAfter('ABABACACAD'),
			'["A2","A2 B2","B2 A2","A2 B2","B2 A2","A2 C2","C2 A2","A2 C2","C2 A2","A2 D2"]'
		)
	})
)

it.effect(
	'leaves every kept release alone when the next one cannot be fetched whole',
	Effect.fnUntraced(function* () {
		assert.strictEqual(yield* keptAfter('ABcaC'), '["A2","A2 B2","A2 B2","A2 B2","B2 C2"]')
	})
)
