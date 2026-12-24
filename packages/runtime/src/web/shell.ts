import {Context, Effect, FiberSet, Function, Layer} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {OpenUrl, Shell, layerShell} from '#client/shell.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import {enableOfflineShell, pageSession} from '#web/client.ts'
import {layerWebTelemetry} from '#web/telemetry.ts'

const reload = Effect.sync(() => location.reload())

// The page's part of the shell: the telemetry it sends to Scope unless `telemetry` is off, its account and socket, and the sign-in that leaves for Gateway.
export function layerWebShell(
	name: string,
	options: {readonly snapshots: readonly string[]; readonly telemetry?: false}
) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const telemetry = yield* options.telemetry === false
				? Effect.succeed(Context.empty())
				: Layer.build(Layer.provide(layerWebTelemetry(`@deslop/${name}`), FetchHttpClient.layer))
			// The account belongs to the shell, while RPC reads run in atoms. Share the one exporter across both.
			if (options.telemetry !== false) Atom.runtime.addGlobalLayer(Layer.succeedContext(telemetry))
			const session = yield* pageSession(name)
			const shell = layerShell(session.protocol, {
				// Stays running until the page is gone.
				acceptSignIn: Effect.andThen(session.leave, Effect.never),
				endSession: session.end,
				leavesForSignIn: true,
				read: session.read,
				recordFirstValue: Context.get(telemetry, FirstValueSink),
				snapshot: session.snapshot
			})

			return Layer.effectDiscard(
				Effect.gen(function* () {
					const account = yield* Shell
					yield* Effect.forkScoped(enableOfflineShell(options.snapshots))
					const askAnew = Effect.flatMap(Atom.get(account.credentials), account.readmit)
					const run = yield* FiberSet.makeRuntime<AtomRegistry.AtomRegistry>()
					// The browser kept this page whole, and who may see it can have changed since: emptied first, or it stays readable until the reload answers. The copy goes too and no late save brings it back, or the reload would open it while nobody can be asked.
					function returned(event: PageTransitionEvent) {
						if (!event.persisted) return
						document.body.replaceChildren()
						run(Effect.andThen(askAnew, reload))
					}
					function marked(event: StorageEvent) {
						if (session.isMarked(event)) run(askAnew)
					}
					function visible() {
						if (document.visibilityState === 'visible') account.recheck()
					}
					yield* Effect.acquireRelease(
						Effect.sync(() => {
							addEventListener('pageshow', returned)
							addEventListener('storage', marked)
							addEventListener('online', account.recheck)
							addEventListener('offline', account.recheck)
							document.addEventListener('visibilitychange', visible)
						}),
						Function.constant(
							Effect.sync(() => {
								removeEventListener('pageshow', returned)
								removeEventListener('storage', marked)
								removeEventListener('online', account.recheck)
								removeEventListener('offline', account.recheck)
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
