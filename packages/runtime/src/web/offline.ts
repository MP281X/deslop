import {Schema} from 'effect'

type AssetList = typeof AssetList.Type
const AssetList = Schema.fromJsonString(Schema.Array(Schema.String))

// A returned HTTP response is authoritative; only a failed fetch can use the offline shell.
// fallow-ignore-next-line unused-export -- The unit tests exercise the standalone navigation policy without a service worker.
export function networkFirst<A>(network: PromiseLike<A>, offline: () => PromiseLike<A>) {
	// oxlint-disable-next-line @deslop/coding-standards/no-native-method-call -- The generated service worker has no Effect runtime; this is its native fetch promise.
	return network.then(undefined, offline)
}

// The generated worker precaches only build artifacts, without credentials, and never stores a navigation response.
export function offlineWorker(version: string, assets: readonly string[]) {
	return `
const prefix = 'deslop-static-'
const version = prefix + '${version}'
const assets = new Set(${Schema.encodeSync(AssetList)(assets)})
const routes = new URL(self.location.href).searchParams.getAll('route')
const networkFirst = (${networkFirst.toString()})
const olderReleases = () => caches.keys().then(keys => {
	const current = keys.indexOf(version)
	return current < 0 ? [] : keys.slice(0, current).filter(key => key.startsWith(prefix))
})
const cached = (release, path) => caches.open(release).then(cache => cache.match(path))
self.addEventListener('install', event => {
	event.waitUntil(caches.open(version).then(cache => cache.addAll(
		Array.from(assets, path => new Request(path, {cache: 'reload', credentials: 'omit', redirect: 'error'}))
	)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
	// Keep the previous immutable assets for windows still drawing the previous release.
	event.waitUntil(olderReleases().then(previous => Promise.all(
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
	event.respondWith((assets.has(url.pathname)
		? cached(version, url.pathname)
		: olderReleases().then(previous => {
			const release = previous.at(-1)
			return release === undefined ? undefined : cached(release, url.pathname)
		})
	).then(response => response || fetch(request)))
})
`
}
