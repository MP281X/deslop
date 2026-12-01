import {Effect, Layer, Option, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {OpenUrl, Shell, layerShell} from '#client/shell.ts'
import {
	addPageTelemetry,
	endPageSession,
	layerPageProtocol,
	leaveForSignIn,
	pageSignIn,
	readPageAccount
} from '#web/client.ts'

// The page's part of the shell: the telemetry it sends to Scope unless `telemetry` is off, its account and socket, and the sign-in that leaves for Auth, which it does by itself unless `autoSignIn` is off and the app draws a link instead.
export function layerWebShell(name: string, options: {readonly autoSignIn?: false; readonly telemetry?: false} = {}) {
	return Layer.unwrap(
		Effect.sync(() => {
			if (options.telemetry !== false) addPageTelemetry(`@deslop/${name}`)
			const autoSignIn = options.autoSignIn !== false
			const shell = layerShell(
				layerPageProtocol,
				{
					acceptSignIn: Effect.as(
						leaveForSignIn(() => pageSignIn(location, autoSignIn)),
						Option.none()
					),
					endSession: endPageSession,
					read: readPageAccount
				},
				autoSignIn
			)

			return pipe(
				Layer.effectDiscard(
					Effect.gen(function* () {
						const account = yield* Shell
						function shown(event: PageTransitionEvent) {
							if (event.persisted) account.returned()
						}
						function visible() {
							if (document.visibilityState === 'visible') account.recheck()
						}
						yield* Effect.acquireRelease(
							Effect.sync(() => {
								addEventListener('pageshow', shown)
								document.addEventListener('visibilitychange', visible)
							}),
							() =>
								Effect.sync(() => {
									removeEventListener('pageshow', shown)
									document.removeEventListener('visibilitychange', visible)
								})
						)
					})
				),
				Layer.provideMerge(shell),
				Layer.provide(FetchHttpClient.layer),
				Layer.merge(OpenUrl.toLayer(() => Effect.void))
			)
		})
	)
}
