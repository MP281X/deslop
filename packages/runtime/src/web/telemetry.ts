import {Cause, Effect, Layer, Option} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {RUNTIME_PATH} from '#shared/schema.ts'
import {clientTelemetry} from '#shared/telemetry.ts'

// Only exports fired while the tab is hidden use `keepalive`: browsers cap keepalive bodies at 64 KiB.
const keepaliveWhenHidden = Layer.effect(
	FetchHttpClient.Fetch,
	Effect.map(FetchHttpClient.Fetch, current => (input, init) => {
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
			return current(input, {...init, keepalive: true})
		}
		return current(input, init)
	})
)

export function layerWebTelemetry(applicationName: string) {
	return Layer.unwrap(
		clientTelemetry({
			config: RUNTIME_PATH,
			// The exporter is a chunk of its own that loads beside the runtime config, so the first paint never waits for it.
			exporter: Effect.tryPromise({
				catch: cause => new Cause.UnknownError(cause, 'The telemetry exporter did not load'),
				try: () => import('#shared/otlp.ts')
			}),
			layerFetch: keepaliveWhenHidden,
			onLeave: Option.some(flush => {
				function left(event: Event) {
					if (event.type === 'pagehide' || document.visibilityState === 'hidden') flush()
				}
				addEventListener('pagehide', left)
				document.addEventListener('visibilitychange', left)
				return () => {
					removeEventListener('pagehide', left)
					document.removeEventListener('visibilitychange', left)
				}
			}),
			runtime: 'web',
			service: `${applicationName}-client`
		})
	)
}
