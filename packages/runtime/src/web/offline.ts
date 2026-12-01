import {Schema} from 'effect'

import type {Absent} from '@deslop/components/model'

type AssetList = typeof AssetList.Type
const AssetList = Schema.fromJsonString(Schema.Array(Schema.String))

// A returned HTTP response is authoritative; only a failed fetch can use the offline shell.
// fallow-ignore-next-line unused-export -- The unit tests exercise the standalone navigation policy without a service worker.
export function networkFirst<A>(network: PromiseLike<A>, offline: () => PromiseLike<A>) {
	// oxlint-disable-next-line @deslop/coding-standards/no-native-method-call -- The generated service worker has no Effect runtime; this is its native fetch promise.
	return network.then(undefined, offline)
}

// oxlint-disable effecttsgo/async-function -- Serialized into the generated service worker without the Effect runtime.
// fallow-ignore-next-line unused-export -- Unit tests exercise the asset order without a service worker.
export async function keptAsset<A>(
	current: string,
	previous: () => PromiseLike<readonly string[]>,
	match: (release: string) => PromiseLike<A | Absent>
) {
	const active = await match(current)
	if (active !== undefined) return active
	for (const release of await previous()) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Later caches are read only if the earlier ones miss.
		const found = await match(release)
		if (found !== undefined) return found
	}
	return undefined
}
// oxlint-enable effecttsgo/async-function

// fallow-ignore-next-line unused-export -- Unit tests replay activation sequences without a service worker.
export function nextActivation(
	current: string,
	releases: readonly {readonly name: string; readonly sequence: number}[]
) {
	const newest: {previous?: {readonly name: string; readonly sequence: number}; sequence: number} = {sequence: 0}
	for (const release of releases) {
		if (release.sequence > newest.sequence) newest.sequence = release.sequence
		if (release.name !== current && release.sequence > (newest.previous?.sequence ?? 0)) newest.previous = release
	}
	return {previous: newest.previous?.name, sequence: newest.sequence + 1}
}

// The generated worker precaches only build artifacts, without credentials, and never stores a navigation response.
export function offlineWorker(version: string, assets: readonly string[]) {
	return `
const prefix = 'deslop-static-'
const version = prefix + '${version}'
const activationMarker = '/.deslop-activation'
const assets = new Set(${Schema.encodeSync(AssetList)(assets)})
const routes = new URL(self.location.href).searchParams.getAll('route')
const networkFirst = (${networkFirst.toString()})
const keptAsset = (${keptAsset.toString()})
const nextActivation = (${nextActivation.toString()})
const otherReleases = () => caches.keys().then(
	keys => keys.filter(key => key.startsWith(prefix) && key !== version)
)
const cached = (release, path) => caches.match(path, {cacheName: release})
self.addEventListener('install', event => {
	event.waitUntil(caches.open(version).then(cache => cache.addAll(
		Array.from(assets, path => new Request(path, {cache: 'reload', credentials: 'omit', redirect: 'error'}))
	)).then(() => self.skipWaiting()))
})
async function activate() {
	const names = [...await otherReleases(), version]
	const activations = await Promise.all(names.map(async name => {
		const marker = await cached(name, activationMarker)
		const sequence = Number(await marker?.text())
		return {name, sequence: Number.isSafeInteger(sequence) && sequence > 0 ? sequence : 0}
	}))
	const next = nextActivation(version, activations)
	// Record activation, not installation: an existing cache can become active again on rollback.
	await (await caches.open(version)).put(activationMarker, new Response(String(next.sequence)))
	await Promise.all(names.filter(name => name !== version && name !== next.previous).map(name => caches.delete(name)))
	await self.clients.claim()
}
self.addEventListener('activate', event => {
	event.waitUntil(activate())
})
self.addEventListener('fetch', event => {
	const request = event.request
	const url = new URL(request.url)
	if (request.method !== 'GET' || url.origin !== self.location.origin) return
	if (request.mode === 'navigate') {
		if (url.pathname !== '/index.html' && !routes.some(path => url.pathname === path ||
			(path !== '/' && path.endsWith('/') && url.pathname.startsWith(path)))) return
		event.respondWith(networkFirst(fetch(request), () => cached(version, '/index.html').then(
			response => response || Response.error()
		)))
		return
	}
	if (url.search !== '' || !url.pathname.startsWith('/assets/')) return
	event.respondWith(keptAsset(version, otherReleases, release => cached(release, url.pathname)).then(
		response => response || fetch(request)
	))
})
`
}
