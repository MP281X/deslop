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

// The generated worker precaches only build artifacts, without credentials, and never stores a navigation response.
export function offlineWorker(version: string, assets: readonly string[]) {
	return `
const prefix = 'deslop-static-'
const version = prefix + '${version}'
const assets = new Set(${Schema.encodeSync(AssetList)(assets)})
const routes = new URL(self.location.href).searchParams.getAll('route')
const networkFirst = (${networkFirst.toString()})
const keptAsset = (${keptAsset.toString()})
const otherReleases = () => caches.keys().then(
	keys => keys.filter(key => key.startsWith(prefix) && key !== version)
)
const cached = (release, path) => caches.match(path, {cacheName: release})
self.addEventListener('install', event => {
	event.waitUntil(caches.open(version).then(cache => cache.addAll(
		Array.from(assets, path => new Request(path, {cache: 'reload', credentials: 'omit', redirect: 'error'}))
	)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
	// Keep one earlier set of immutable assets for windows still drawing an earlier release.
	event.waitUntil(otherReleases().then(previous => Promise.all(
		previous.slice(0, -1).map(key => caches.delete(key))
	)).then(() => self.clients.claim()))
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
