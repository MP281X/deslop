import {Cause, Effect, Layer} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {RUNTIME_PATH} from '#shared/schema.ts'
import {clientTelemetry} from '#shared/telemetry.ts'

// Only exports fired while the tab is hidden use `keepalive`: browsers cap keepalive bodies at 64 KiB.
const keepaliveWhenHidden = Layer.effect(
	FetchHttpClient.Fetch,
	Effect.map(FetchHttpClient.Fetch, current => (input, init) => {
		if (document.visibilityState === 'hidden') {
			return current(input, {...init, keepalive: true})
		}
		return current(input, init)
	})
)

export function layerWebTelemetry(applicationName: string) {
	return clientTelemetry({
		config: RUNTIME_PATH,
		// The exporter is a chunk of its own that loads beside the runtime config, so the first paint never waits for it.
		exporter: Effect.tryPromise({
			catch: cause => new Cause.UnknownError(cause, 'The telemetry exporter did not load'),
			try: () => import('#shared/otlp.ts')
		}),
		layerFetch: keepaliveWhenHidden,
		onLeave: flush =>
			Effect.map(Effect.abortSignal, signal => {
				addEventListener('pagehide', flush, {signal})
				document.addEventListener(
					'visibilitychange',
					() => {
						if (document.visibilityState === 'hidden') flush()
					},
					{signal}
				)
			}),
		runtime: 'web',
		service: `${applicationName}-client`
	}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer))
}
