import {Schema} from 'effect'

export type AssetList = typeof AssetList.Type
export const AssetList = Schema.fromJsonString(Schema.Array(Schema.String))

// The service worker runs this as plain JavaScript, without the Effect runtime.
export function nextActivation(
	current: string,
	releases: readonly {readonly name: string; readonly sequence: number}[]
) {
	// With no other release, the previous one is the current one, which is kept anyway.
	const newest = {previous: {name: current, sequence: 0}, sequence: 0}
	for (const release of releases) {
		if (release.sequence > newest.sequence) newest.sequence = release.sequence
		if (release.name !== current && release.sequence > newest.previous.sequence) newest.previous = release
	}
	// oxlint-disable-next-line @deslop/lint/library-operation -- The offline worker embeds this function without Effect imports.
	return {previous: newest.previous.name, sequence: newest.sequence + 1}
}

// The generated worker precaches only build artifacts, without credentials, and never stores a navigation response.
export function offlineWorker(version: string, assets: readonly string[]) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- The synchronous Vite hook only passes emitted asset paths, all strings.
	const paths = Schema.encodeSync(AssetList)(assets)
	return `
const prefix = 'deslop-static-'
const version = prefix + '${version}'
const activationMarker = '/.deslop-activation'
const assets = new Set(${paths})
const routes = new URL(self.location.href).searchParams.getAll('route')
const nextActivation = (${nextActivation.toString()})
const otherReleases = () => caches.keys().then(
	keys => keys.filter(key => key.startsWith(prefix) && key !== version)
)
const cached = (release, path) => caches.match(path, {cacheName: release})
self.addEventListener('install', event => {
	event.waitUntil(caches.open(version).then(cache => cache.addAll(
		Array.from(assets, path => new Request(path, {cache: path.startsWith('/assets/') ? 'force-cache' : 'reload', credentials: 'omit', redirect: 'error'}))
	)).then(() => self.skipWaiting()))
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
