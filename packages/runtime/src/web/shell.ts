import {Boolean, Context, Effect, Layer, Option, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'

import {OpenUrl, Shell, layerShell} from '#client/shell.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import {endPageSession, layerPageProtocol, leaveForSignIn, pageSignIn, readPageAccount} from '#web/client.ts'
import {layerWebTelemetry} from '#web/telemetry.ts'

// The page's part of the shell: the telemetry it sends to Scope unless `telemetry` is off, its account and socket, and the sign-in that leaves for Auth, which it does by itself unless `autoSignIn` is off and the app draws a link instead.
export function layerWebShell(name: string, options: {readonly autoSignIn?: false; readonly telemetry?: false} = {}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const telemetry = yield* Boolean.match(options.telemetry !== false, {
				onFalse: () => Effect.succeed(Context.empty()),
				onTrue: () => Layer.build(Layer.provide(layerWebTelemetry(`@deslop/${name}`), FetchHttpClient.layer))
			})
			// The account belongs to the shell, while RPC reads run in atoms. Share the one exporter across both.
			if (options.telemetry !== false) Atom.runtime.addGlobalLayer(Layer.succeedContext(telemetry))
			const autoSignIn = options.autoSignIn !== false
			const shell = layerShell(
				layerPageProtocol,
				{
					acceptSignIn: Effect.as(
						leaveForSignIn(() => pageSignIn(location, autoSignIn)),
						Option.none()
					),
					endSession: endPageSession,
					read: readPageAccount,
					recordFirstValue: Context.get(telemetry, FirstValueSink)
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
