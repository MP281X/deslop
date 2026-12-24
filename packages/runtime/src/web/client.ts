import {Effect, Layer, Option, Predicate} from 'effect'

import {FetchHttpClient, Headers, HttpClientRequest} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Socket} from 'effect/socket'

import {layerWebTelemetry} from './telemetry.ts'

import {readAccount} from '#client/account.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import {SignOutOutcome, askAgainUnanswered} from '#client/sign-out.ts'
import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotEntry, SnapshotHostOptions, SnapshotStorage} from '#client/snapshot.ts'
import {isSignOutConfirmed} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {RPC_PATH, SIGN_OUT_PATH} from '#shared/schema.ts'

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

export const layerPageProtocol = Socket.layerWebSocket(Effect.sync(() => `${location.origin}${RPC_PATH}`)).pipe(
	Layer.provide(Socket.layerWebSocketConstructorGlobal),
	layerSocketProtocol
)

// Scope's page skips telemetry so it never traces itself.
export function addPageTelemetry(applicationName: string) {
	Atom.runtime.addGlobalLayer(Layer.provide(layerWebTelemetry(applicationName), FetchHttpClient.layer))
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
	return {app: name, hasSession: Effect.succeed(true), origin: location.origin, storage} satisfies SnapshotHostOptions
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
