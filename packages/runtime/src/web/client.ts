import {Effect, Layer} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Socket} from 'effect/socket'

import {layerWebTelemetry} from './telemetry.ts'

import {readAccount} from '#client/account.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import {signInUrl} from '#shared/auth.ts'
import {RPC_PATH} from '#shared/schema.ts'

// Without an issuer the account is the developer, who cannot sign out.
export const accountAtom = Atom.runtime(FetchHttpClient.layer).atom(readAccount(''))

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
	form.action = `/auth/sign-out?${new URLSearchParams({next: location.href})}`
	document.body.append(form)
	form.submit()
}

export const pageSignIn = leaveForSignIn(() => location.replace(signInUrl(location.href)))
