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

const pageLeave =
	typeof document !== 'undefined' && typeof addEventListener === 'function'
		? Option.some((flush: () => void) => {
				function onLeave(event: Event) {
					if (event.type === 'pagehide' || document.visibilityState === 'hidden') flush()
				}
				addEventListener('pagehide', onLeave)
				document.addEventListener('visibilitychange', onLeave)
				return () => {
					removeEventListener('pagehide', onLeave)
					document.removeEventListener('visibilitychange', onLeave)
				}
			})
		: Option.none()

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
			onLeave: pageLeave,
			runtime: 'web',
			service: `${applicationName}-client`
		})
	)
}
