import {Schema} from 'effect'

type AssetList = typeof AssetList.Type
const AssetList = Schema.fromJsonString(Schema.Array(Schema.String))

// The generated worker never makes a credentialed request or stores a runtime response.
export function offlineWorker(version: string, assets: readonly string[]) {
	return `
const prefix = 'deslop-static-'
const version = prefix + '${version}'
const assets = new Set(${Schema.encodeSync(AssetList)(assets)})
const routes = new URL(self.location.href).searchParams.getAll('route')
self.addEventListener('install', event => {
	event.waitUntil(caches.open(version).then(cache => cache.addAll(
		Array.from(assets, path => new Request(path, {cache: 'reload', credentials: 'omit', redirect: 'error'}))
	)))
})
self.addEventListener('activate', event => {
	event.waitUntil(caches.keys().then(keys => Promise.all(
		keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key))
	)).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
	const request = event.request
	const url = new URL(request.url)
	if (request.method !== 'GET' || url.origin !== self.location.origin) return
	const document = request.mode === 'navigate' && routes.some(path => url.pathname === path ||
		(path !== '/' && path.endsWith('/') && url.pathname.startsWith(path)))
	const key = document ? '/index.html' : url.pathname
	if (!assets.has(key) || (!document && url.search !== '')) return
	event.respondWith(caches.open(version).then(cache => cache.match(key)).then(
		response => response || fetch(request)
	))
})
`
}
