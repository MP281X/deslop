import {Effect, Layer, pipe} from 'effect'

import {FetchHttpClient, HttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Socket} from 'effect/socket'

import {layerWebTelemetry} from './telemetry.ts'

import {readAccount} from '#client/account.ts'
import type {SignOutOutcome} from '#client/account.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import {signInUrl} from '#shared/auth.ts'
import {RPC_PATH, SIGN_OUT_PATH} from '#shared/schema.ts'

// Without an issuer the account is the developer, who cannot sign out.
export const readPageAccount = readAccount('')

export const endPageSession = pipe(
	HttpClient.post(SIGN_OUT_PATH, {headers: {accept: 'application/json'}}),
	Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'same-origin', redirect: 'error'}),
	Effect.timeout('10 seconds'),
	Effect.interruptible,
	Effect.map(response => response.status === 204),
	Effect.catch(cause => Effect.as(Effect.logWarning('Auth did not confirm sign-out', cause), false)),
	Effect.map(confirmed => {
		if (confirmed) return {local: 'ended', remote: 'confirmed'} satisfies SignOutOutcome
		return {local: 'unconfirmed', remote: 'unconfirmed'} satisfies SignOutOutcome
	})
)

export const layerPageProtocol = layerSocketProtocol(
	Layer.provide(
		Socket.layerWebSocket(Effect.sync(() => `${location.origin}${RPC_PATH}`)),
		Socket.layerWebSocketConstructorGlobal
	)
)

// Scope's page skips telemetry so it never traces itself.
export function addPageTelemetry(applicationName: string) {
	Atom.runtime.addGlobalLayer(Layer.provide(layerWebTelemetry(applicationName), FetchHttpClient.layer))
}

// A sign-in that leaves the page by `leave`, and stays running until the page is gone; a page the browser brings back from its cache ends it unsigned, so the button returns.
export function leaveForSignIn(leave: () => void) {
	return Effect.callback<boolean>(resume => {
		function shown(event: PageTransitionEvent) {
			if (event.persisted) resume(Effect.succeed(false))
		}
		addEventListener('pageshow', shown)
		leave()
		return Effect.sync(() => removeEventListener('pageshow', shown))
	})
}

// Posts to Auth's sign-out, which sends the page back to where it was.
export function submitSignOut() {
	const form = document.createElement('form')
	form.hidden = true
	form.method = 'post'
	form.action = `${SIGN_OUT_PATH}?${new URLSearchParams({next: location.href})}`
	document.body.append(form)
	form.submit()
}

// A manual sign-in leaves the app in Back history; an automatic redirect must not bring the caller back into it.
export function pageSignIn(
	page: {readonly assign: (url: string) => void; readonly href: string; readonly replace: (url: string) => void},
	autoSignIn: boolean
) {
	const target = signInUrl(page.href)
	if (autoSignIn) {
		page.replace(target)
		return
	}
	page.assign(target)
}
