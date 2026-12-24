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
// Every install writes a cache of its own, named by its release: one that fails takes nothing from a release that works, even the same one.
const stored = own => caches.keys().then(
	keys => keys.filter(key => key.startsWith(prefix) && (key.split(':')[0] === version) === own)
)
async function install() {
	const responses = await Promise.all(Array.from(assets, async path => {
		const response = await fetch(new Request(path, {cache: path.startsWith('/assets/') ? 'force-cache' : 'reload', credentials: 'omit', redirect: 'error'}))
		if (!response.ok) throw new TypeError(path + ' answered ' + response.status)
		// The whole of it, so a connection lost half way fails here and not while a cache is written.
		await response.clone().blob()
		return [path, response]
	}))
	const name = version + ':' + crypto.randomUUID()
	const cache = await caches.open(name)
	try {
		await Promise.all(responses.map(([path, response]) => cache.put(path, response)))
	} catch (error) {
		// A cache that is full would count as the release before the next one.
		await caches.delete(name)
		throw error
	}
	await self.skipWaiting()
}
self.addEventListener('install', event => {
	event.waitUntil(install())
})
// The first of this release's caches is whole while another install writes the next.
async function shell() {
	const [name] = await stored(true)
	return (await caches.match('/index.html', {cacheName: name})) || Response.error()
}
// CacheStorage lists caches in the order they were made. This install's stays, and the release before it, for the pages it still has open.
async function activate() {
	const replaced = [...(await stored(true)).slice(0, -1), ...(await stored(false)).slice(0, -1)]
	await Promise.all(replaced.map(name => caches.delete(name)))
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
		event.respondWith(fetch(request).then(undefined, shell))
		return
	}
	if (url.search !== '' || !url.pathname.startsWith('/assets/')) return
	// A file here is named by its content, so any kept release's copy is the right one.
	event.respondWith(caches.match(url.pathname).then(response => response || fetch(request)))
})
`
}
