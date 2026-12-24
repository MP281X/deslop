import {Schema} from 'effect'

export type AssetList = typeof AssetList.Type
export const AssetList = Schema.fromJsonString(Schema.Array(Schema.String))

// The generated worker precaches only build artifacts, without credentials, and never stores a navigation response.
export function offlineWorker(version: string, assets: readonly string[]) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- The synchronous Vite hook only passes emitted asset paths, all strings.
	const paths = Schema.encodeSync(AssetList)(assets)
	return `
const prefix = 'deslop-static-'
const version = prefix + '${version}'
const assets = new Set(${paths})
const routes = new URL(self.location.href).searchParams.getAll('route')
const otherReleases = () => caches.keys().then(
	keys => keys.filter(key => key.startsWith(prefix) && key !== version)
)
const cached = (release, path) => caches.match(path, {cacheName: release})
async function install() {
	const responses = await Promise.all(Array.from(assets, async path => {
		const response = await fetch(new Request(path, {cache: path.startsWith('/assets/') ? 'force-cache' : 'reload', credentials: 'omit', redirect: 'error'}))
		if (!response.ok) throw new TypeError(path + ' answered ' + response.status)
		// The whole of it, so a connection lost half way fails here and not while a cache is written.
		await response.clone().blob()
		return [path, response]
	}))
	// CacheStorage lists caches in the order they were made, so a release that comes back is stored again as the newest.
	await caches.delete(version)
	const cache = await caches.open(version)
	try {
		await Promise.all(responses.map(([path, response]) => cache.put(path, response)))
	} catch (error) {
		// A cache that is full would count as the release before the next one.
		await caches.delete(version)
		throw error
	}
	await self.skipWaiting()
}
self.addEventListener('install', event => {
	event.waitUntil(install())
})
// A cache miss is the Cache API's own undefined; older releases are read only if the active one misses.
async function keptAsset(path) {
	const active = await cached(version, path)
	if (active !== undefined) return active
	for (const release of await otherReleases()) {
		const found = await cached(release, path)
		if (found !== undefined) return found
	}
	return undefined
}
// The release before this one stays, for the pages it still has open.
async function activate() {
	await Promise.all((await otherReleases()).slice(0, -1).map(name => caches.delete(name)))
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
		// A returned HTTP response is authoritative; only a failed fetch can use the offline shell.
		event.respondWith(fetch(request).then(undefined, () => cached(version, '/index.html').then(
			response => response || Response.error()
		)))
		return
	}
	if (url.search !== '' || !url.pathname.startsWith('/assets/')) return
	event.respondWith(keptAsset(url.pathname).then(
		response => response || fetch(request)
	))
})
`
}
