import {Array, Context, Effect, FiberSet, Layer, String} from 'effect'

import {FetchHttpClient, HttpClientRequest} from 'effect/http'
import {Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {Shell, layerShell} from '#client/shell.ts'
import {UpdateApp} from '#client/version.ts'
import {fetchDecoded, okText} from '#shared/fetch.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import {pageSession, pageWakes} from '#web/client.ts'
import {layerWebTelemetry} from '#web/telemetry.ts'

const reload = Effect.sync(() => location.reload())

// Whether the server would send this page's own program again: each build names its files by what they hold.
const standing = fetchDecoded(HttpClientRequest.get('/', {headers: {accept: 'text/html'}}), okText, '10 seconds').pipe(
	Effect.map(html =>
		Array.every([...document.querySelectorAll('script[type="module"][src^="/"]')], script =>
			String.includes(html, script.getAttribute('src') ?? '')
		)
			? ('Same' as const)
			: ('Ready' as const)
	),
	Effect.option
)

// The page's part of the shell: the telemetry it sends to Scope unless `telemetry` is off, its account and socket, and the sign-in that leaves for Gateway.
export function layerWebShell(name: string, options: {readonly telemetry?: false} = {}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const telemetry = yield* options.telemetry === false
				? Effect.succeed(Context.empty())
				: Layer.build(layerWebTelemetry(`@deslop/${name}`))
			// The account belongs to the shell, while RPC reads run in atoms. Share the one exporter across both.
			if (options.telemetry !== false) Atom.runtime.addGlobalLayer(Layer.succeedContext(telemetry))
			const session = yield* pageSession(name)
			const shell = layerShell(
				session.protocol,
				{
					// Stays running until the page is gone.
					acceptSignIn: Effect.andThen(session.leave, Effect.never),
					endSession: session.end,
					leavesForSignIn: true,
					read: session.read,
					recordFirstValue: Context.get(telemetry, FirstValueSink),
					snapshot: session.snapshot
				},
				standing
			)

			return Layer.effectDiscard(
				Effect.gen(function* () {
					const account = yield* Shell
					const askAnew = Effect.flatMap(Atom.get(account.credentials), account.readmit)
					const run = yield* FiberSet.makeRuntime<AtomRegistry.AtomRegistry>()
					const signal = yield* Effect.abortSignal
					// The browser kept this page whole, and who may see it can have changed since: emptied first, or it stays readable until the reload answers. The copy goes too and no late save brings it back, or the reload would open it while nobody can be asked.
					addEventListener(
						'pageshow',
						event => {
							if (!event.persisted) return
							document.body.replaceChildren()
							run(Effect.andThen(askAnew, reload))
						},
						{signal}
					)
					addEventListener('offline', account.recheck, {signal})
					yield* pageWakes(account.retry)
				})
			).pipe(
				Layer.merge(UpdateApp.toLayer(Effect.map(Shell, account => () => account.updateBy(reload)))),
				Layer.provideMerge(shell),
				Layer.provide(FetchHttpClient.layer)
			)
		})
	)
}
