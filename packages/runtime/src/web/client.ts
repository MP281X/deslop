import {DateTime, Effect, Layer, Option, Predicate, Ref, Schema} from 'effect'

import {Cookies, FetchHttpClient, Headers, HttpClientRequest} from 'effect/http'
import {Socket} from 'effect/socket'

import {readAccount} from '#client/account.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import {endSession, unconfirmed} from '#client/sign-out.ts'
import {SnapshotEntry, SnapshotError} from '#client/snapshot.ts'
import type {SnapshotHostOptions} from '#client/snapshot.ts'
import {AuthError, SIGNED_IN_COOKIE, SIGNED_OUT_COOKIE, isSignedIn, signInUrl, signedCookie} from '#shared/auth.ts'
import {RPC_PATH, SIGN_OUT_PATH} from '#shared/schema.ts'

// Read each time: another app's page, a server's answer or the browser itself may have changed it.
const signedIn = Effect.sync(() => isSignedIn(Cookies.parseHeader(document.cookie)))

// What the browser keeps, asked at once.
function asked<A>(ask: () => A) {
	return Effect.try({catch: cause => SnapshotError.make({cause}), try: ask})
}

// BrowserRouter announces a route outside the app root, sometimes a frame after navigation.
const clearAnnouncement = asked(() => {
	const region = document.querySelector('body > [aria-live="polite"][aria-atomic="true"]')
	region?.replaceChildren()
	requestAnimationFrame(() => region?.replaceChildren())
})

const signInFirst = AuthError.make({message: 'Sign in first', reason: 'SignIn'})

// Without an issuer the account is the developer, who cannot sign out.
const readPageAccount = readAccount('', Headers.empty)

const endPageSession = Effect.provideService(
	endSession(HttpClientRequest.post(SIGN_OUT_PATH, {headers: {accept: 'application/json'}}), unconfirmed.message),
	FetchHttpClient.RequestInit,
	{credentials: 'same-origin', redirect: 'error'}
)

// A page wakes when it is looked at again or its network returns; one in a hidden tab waits its turn until then.
export function pageWakes(wake: () => void) {
	function look() {
		if (document.visibilityState === 'visible') wake()
	}
	return Effect.map(Effect.abortSignal, signal => {
		addEventListener('online', look, {signal})
		document.addEventListener('visibilitychange', look, {signal})
	})
}

function layerProtocolAfter(ready: Effect.Effect<void>) {
	const socket = Socket.layerWebSocket(Effect.map(ready, () => `${location.origin}${RPC_PATH}`))
	return layerSocketProtocol(Layer.provide(socket, Socket.layerWebSocketConstructorGlobal), pageWakes)
}

export const layerPageProtocol = layerProtocolAfter(Effect.void)

// Told to every app of this browser at once, the closed ones and those out of reach included. Safari forgets after a week what a page wrote, so the sign-in goes as well.
const signOutHere = Effect.ignore(
	asked(() => {
		const options = signedCookie(location.origin)
		for (const cookie of [
			Cookies.makeCookieUnsafe(SIGNED_OUT_COOKIE, '1', options),
			Cookies.makeCookieUnsafe(SIGNED_IN_COOKIE, '', {...options, maxAge: 0})
		]) {
			// oxlint-disable-next-line unicorn/no-document-cookie -- written before the page can be left, which the Cookie Store's promise is not.
			document.cookie = Cookies.serializeCookie(cookie)
		}
	}),
	{log: 'Warn', message: 'The other apps could not be told of the sign-out'}
)

// What this browser keeps for an app: its copy, and the mark of a sign-out Gateway did not confirm.
type PageEntry = typeof PageEntry.Type
const PageEntry = Schema.Literals([...SnapshotEntry.literals, 'held'])

function store(entry: PageEntry) {
	return entry === 'held' ? sessionStorage : localStorage
}

// A page's session, its cookie shared by every app. Once a sign-out begins the page draws nothing and opens no connection until Gateway confirms it or someone signs in: the mark outlives a reload, and only an address back from a sign-in names it.
export const pageSession = Effect.fnUntraced(function* (name: string) {
	function key(entry: PageEntry) {
		return `deslop.${name}.snapshot.${entry}`
	}
	const storage = {
		read: (entry: PageEntry) =>
			Effect.map(Effect.option(asked(() => store(entry).getItem(key(entry)))), Option.flatMap(Option.fromNullishOr)),
		remove: (entry: PageEntry) => asked(() => store(entry).removeItem(key(entry))),
		write: (entry: PageEntry, text: string) => asked(() => store(entry).setItem(key(entry), text))
	}
	const unsaved = yield* Ref.make(false)
	// Whether this page shows what a sign-in opened: out of reach later, the browser still knows when that is over.
	const opened = yield* Ref.make(yield* signedIn)
	const read = readPageAccount.pipe(
		Effect.tap(account => Ref.set(opened, account.signOut)),
		Effect.catchIf(
			error => error.reason === 'Unavailable',
			error =>
				Ref.get(opened).pipe(
					Effect.zipWith(signedIn, (was, is) => was && !is),
					Effect.flatMap(over => Effect.fail(over ? signInFirst : error))
				)
		)
	)
	const mark = storage.read('held')
	const forget = Effect.ignore(storage.remove('held'), {log: 'Warn', message: 'The sign-out mark could not be removed'})
	if (Option.exists(yield* mark, id => location.hash === `#${id}`)) {
		yield* forget
		history.replaceState(history.state, '', `${location.pathname}${location.search}`)
	}
	const held = Effect.zipWith(Ref.get(unsaved), mark, (here, saved) => here || Option.isSome(saved))
	return {
		end: Effect.gen(function* () {
			const id = `${DateTime.toEpochMillis(yield* DateTime.now)}`
			yield* signOutHere
			yield* storage.write('held', id).pipe(
				Effect.tapError(cause => Effect.logWarning('The sign-out mark could not be saved', cause)),
				Effect.catch(() => Ref.set(unsaved, true))
			)
			yield* endPageSession
			yield* Ref.set(unsaved, false)
			yield* forget
		}),
		leave: Effect.map(mark, id => {
			const next = Option.map(id, value => new URL(`#${value}`, location.href).href)
			location.assign(signInUrl(Option.getOrElse(next, () => location.href)))
		}),
		protocol: layerProtocolAfter(Effect.flatMap(held, is => (is ? Effect.never : Effect.void))),
		read: Effect.flatMap(held, is => (is ? unconfirmed : read)),
		snapshot: {
			app: name,
			clearFiles: [clearAnnouncement],
			hasSession: signedIn,
			origin: location.origin,
			storage
		} satisfies SnapshotHostOptions
	}
})

export const enableOfflineShell = Effect.fn('Client.enableOfflineShell')(function* (routes: readonly string[]) {
	if (!Predicate.hasProperty(navigator, 'serviceWorker')) return
	const query = new URLSearchParams()
	for (const route of routes) query.append('route', route)
	yield* Effect.ignore(
		Effect.tryPromise({
			catch: cause => SnapshotError.make({cause}),
			try: () => navigator.serviceWorker.register(`/offline.js?${query}`, {updateViaCache: 'none'})
		}),
		{log: 'Warn', message: 'The offline shell could not be installed'}
	)
})
