import {Cause, Context, Effect, FiberSet, Layer, Option, Predicate} from 'effect'

import {FetchHttpClient, Headers, HttpClient, HttpClientRequest} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Socket} from 'effect/socket'

import {layerWebTelemetry} from './telemetry.ts'

import {readAccount} from '#client/account.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import type {SignInMode} from '#client/shell.ts'
import {SignOutOutcome, askAgainUnanswered} from '#client/sign-out.ts'
import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {isSignOutConfirmed, signInUrl} from '#shared/auth.ts'
import {fetchDecoded, okText} from '#shared/fetch.ts'
import {GUEST_PATH, RPC_PATH, SIGN_OUT_PATH} from '#shared/schema.ts'

// Without an issuer the account is the developer, who cannot sign out.
export const readPageAccount = readAccount('', Headers.empty)

export const endPageSession = askAgainUnanswered(
	fetchDecoded(
		HttpClientRequest.post(SIGN_OUT_PATH, {headers: {accept: 'application/json'}}),
		response => Effect.succeed(isSignOutConfirmed(response.status)),
		'10 seconds'
	)
).pipe(
	Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'same-origin', redirect: 'error'}),
	Effect.interruptible,
	Effect.catch(error => Effect.as(Effect.logWarning('Gateway did not confirm sign-out', error), false)),
	Effect.map(confirmed => {
		if (confirmed) return SignOutOutcome.make({local: 'ended', remote: 'confirmed'})
		return SignOutOutcome.make({local: 'unconfirmed', remote: 'unconfirmed'})
	})
)

const pageSocket = Effect.sync(() => `${location.origin}${RPC_PATH}`)

function pageProtocol(url: Effect.Effect<string>) {
	return Socket.layerWebSocket(url).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal), layerSocketProtocol)
}

export const layerPageProtocol = pageProtocol(pageSocket)

// Serialize the first requests across tabs so the second request already carries the first
// response's HttpOnly cookie. If storage or locks are denied, presence remains available.
export const layerGuestPageProtocol = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
			const start = fetchDecoded(HttpClientRequest.post(GUEST_PATH), okText, '5 seconds').pipe(
				Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'same-origin', redirect: 'error'}),
				Effect.provideService(HttpClient.HttpClient, client),
				Effect.ignore({log: 'Warn', message: 'Guest session unavailable'})
			)
			return pageProtocol(
				Effect.scoped(
					Effect.gen(function* () {
						const run = yield* FiberSet.makeRuntimePromise()
						const locked = yield* Effect.option(
							Effect.tryPromise({
								catch: cause => new Cause.UnknownError(cause, 'Guest lock unavailable'),
								try: signal => navigator.locks.request(GUEST_PATH, {signal}, () => run(start))
							})
						)
						if (Option.isNone(locked)) yield* start
						return yield* pageSocket
					})
				)
			)
		})
	),
	FetchHttpClient.layer
)

// Scope's page skips telemetry so it never traces itself.
export function addPageTelemetry(applicationName: string) {
	Atom.runtime.addGlobalLayer(Layer.provide(layerWebTelemetry(applicationName), FetchHttpClient.layer))
}

// A sign-in that leaves the page by `leave`, and stays running until the page is gone; a page the browser brings back from its cache ends it unsigned, so the button returns.
export const leaveForSignIn = Effect.fn('Client.leaveForSignIn')((leave: () => void) =>
	Effect.callback<boolean>(resume => {
		function shown(event: PageTransitionEvent) {
			if (event.persisted) resume(Effect.succeed(false))
		}
		addEventListener('pageshow', shown)
		leave()
		return Effect.sync(() => removeEventListener('pageshow', shown))
	})
)

// A manual sign-in leaves the app in Back history; an automatic redirect must not bring the caller back into it.
export function pageSignIn(
	page: {readonly assign: (url: string) => void; readonly href: string; readonly replace: (url: string) => void},
	signIn: SignInMode
) {
	const target = signInUrl(page.href)
	if (signIn === 'automatic') {
		page.replace(target)
		return
	}
	page.assign(target)
}

export function pageSnapshots(name: string) {
	function key(entry: SnapshotEntry) {
		return `deslop.${name}.snapshot.${entry}`
	}
	const storage = {
		read: entry =>
			Effect.map(
				Effect.option(
					Effect.try({catch: cause => SnapshotError.make({cause}), try: () => localStorage.getItem(key(entry))})
				),
				Option.flatMap(Option.fromNullishOr)
			),
		remove: entry =>
			Effect.try({catch: cause => SnapshotError.make({cause}), try: () => localStorage.removeItem(key(entry))}),
		write: (entry, text) =>
			Effect.try({catch: cause => SnapshotError.make({cause}), try: () => localStorage.setItem(key(entry), text)})
	} satisfies SnapshotStorage
	return {app: name, hasSession: Option.none(), origin: location.origin, storage}
}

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
