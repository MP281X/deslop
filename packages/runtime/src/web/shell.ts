import {Context, Effect, Function, Layer, Option, Predicate} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'

import {OpenUrl, Shell, layerShell} from '#client/shell.ts'
import type {SignInMode} from '#client/shell.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import {
	enableOfflineShell,
	endPageSession,
	layerPageProtocol,
	leaveForSignIn,
	pageSignIn,
	pageSnapshots,
	readPageAccount
} from '#web/client.ts'
import {layerWebTelemetry} from '#web/telemetry.ts'

// The page's part of the shell: the telemetry it sends to Scope unless `telemetry` is off, its account and socket, and the sign-in that leaves for Gateway, which it does by itself unless `signIn` is `manual` and the app draws a link instead.
export function layerWebShell(
	name: string,
	options: {readonly signIn?: SignInMode; readonly snapshots?: readonly string[]; readonly telemetry?: false} = {}
) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const telemetry = yield* options.telemetry === false
				? Effect.succeed(Context.empty())
				: Layer.build(Layer.provide(layerWebTelemetry(`@deslop/${name}`), FetchHttpClient.layer))
			// The account belongs to the shell, while RPC reads run in atoms. Share the one exporter across both.
			if (options.telemetry !== false) Atom.runtime.addGlobalLayer(Layer.succeedContext(telemetry))
			const signIn = options.signIn ?? 'automatic'
			const shell = layerShell(
				layerPageProtocol,
				{
					acceptSignIn: Effect.as(
						leaveForSignIn(() => pageSignIn(location, signIn)),
						Option.none()
					),
					endSession: endPageSession,
					// A 403 can leave a valid HttpOnly cookie. Offer the sign-out relay even though JS cannot inspect it.
					hasSession: Option.some(Effect.succeed(true)),
					leavesForSignIn: true,
					read: readPageAccount,
					recordFirstValue: Context.get(telemetry, FirstValueSink),
					snapshot: Option.map(Option.fromUndefinedOr(options.snapshots), () => pageSnapshots(name))
				},
				signIn
			)

			return Layer.effectDiscard(
				Effect.gen(function* () {
					const account = yield* Shell
					if (Predicate.isNotUndefined(options.snapshots)) {
						yield* Effect.forkScoped(enableOfflineShell(options.snapshots))
					}
					function shown(event: PageTransitionEvent) {
						if (event.persisted) account.returned()
					}
					function visible() {
						if (document.visibilityState === 'visible') account.recheck()
					}
					yield* Effect.acquireRelease(
						Effect.sync(() => {
							addEventListener('pageshow', shown)
							if (Predicate.isNotUndefined(options.snapshots)) {
								addEventListener('online', account.recheck)
								addEventListener('offline', account.recheck)
							}
							document.addEventListener('visibilitychange', visible)
						}),
						Function.constant(
							Effect.sync(() => {
								removeEventListener('pageshow', shown)
								if (Predicate.isNotUndefined(options.snapshots)) {
									removeEventListener('online', account.recheck)
									removeEventListener('offline', account.recheck)
								}
								document.removeEventListener('visibilitychange', visible)
							})
						)
					)
				})
			).pipe(
				Layer.provideMerge(shell),
				Layer.provide(FetchHttpClient.layer),
				Layer.merge(OpenUrl.toLayer(() => Effect.void))
			)
		})
	)
}
