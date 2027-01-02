import {Array, DateTime, Duration, Effect, Function, Layer, Number, Option, Ref, Struct, Tuple, pipe} from 'effect'

import {Toolkit} from 'effect/ai'
import {HttpClient, HttpClientRequest} from 'effect/http'

import {compactCountFormat, nounOf} from '@deslop/components/format'
import {figureWidget, FigureScene} from '@deslop/components/widget'
import {runApp} from '@deslop/runtime/server/cli'
import {machineClient} from '@deslop/runtime/server/machine'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {layerNotifications} from '@deslop/runtime/server/notifications'
import {Origins} from '@deslop/runtime/server/origins'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'
import {ActiveFaults, DEPLOY_FAULTS_PATH, DEPLOY_LOCAL_PORT} from '@deslop/runtime/shared/faults'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {batteryHttp} from '#battery/handlers.ts'
import {Battery} from '#battery/server.ts'
import {healthToolHandlers, healthTools} from '#health/mcp.ts'
import {Health} from '#health/server.ts'
import {ingestionHttp} from '#ingestion/handlers.ts'
import {Ingestion} from '#ingestion/server.ts'
import {searchToolHandlers, searchTools} from '#search/mcp.ts'
import {Search} from '#search/server.ts'
import {scopeNotices} from '#telemetry/notifications.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {traceAppHandlers, traceAppTools} from '#traces/mcp.ts'

const toolkit = Toolkit.merge(healthTools, searchTools, traceAppTools)

const layerServices = Layer.mergeAll(Health.layer, Search.layer, Ingestion.layer).pipe(
	Layer.provideMerge(Battery.layer),
	Layer.provideMerge(Telemetry.layer)
)

const handlers = WallRpcs.admin.toLayer(
	Effect.gen(function* () {
		const health = yield* Health
		return WallRpcs.admin.of({
			// Its tiles only show what broke.
			'wall.act': Function.constant(Effect.void),
			'wall.watch': () => health.watch
		})
	})
)

function fetchDeployFaults(http: HttpClient.HttpClient, url: string | URL) {
	return fetchDecoded(HttpClientRequest.get(url), okJson(ActiveFaults), '2 seconds').pipe(
		Effect.provideService(HttpClient.HttpClient, http),
		// Never let Deploy being unreachable create a Scope trace or alert of its own.
		Effect.withTracerEnabled(false)
	)
}

runApp({
	access: 'admin',
	icon,
	receiver: true,
	routes: Layer.provide(
		Layer.mergeAll(
			Layer.unwrap(
				Effect.gen(function* () {
					const health = yield* Health
					const telemetry = yield* Telemetry
					const domain = (yield* Origins).domain
					const http = yield* machineClient
					const deployDownSince = yield* Ref.make(Option.none<DateTime.Utc>())
					// Deploy's active faults, queried over loopback first so Scope still reaches Deploy when Caddy is down; when Deploy stays unreachable for two minutes, Scope alerts on Deploy too.
					const deployStatus = Option.match(domain, {
						onNone: () =>
							Effect.succeed({deploy: Option.none<ActiveFaults>(), deployDown: Option.none<DateTime.Utc>()}),
						onSome: Effect.fnUntraced(function* (target) {
							const now = yield* DateTime.now
							const local = yield* Effect.option(
								fetchDeployFaults(http, `http://127.0.0.1:${DEPLOY_LOCAL_PORT}${DEPLOY_FAULTS_PATH}`)
							)
							const found = yield* Option.isSome(local)
								? Effect.succeed(local)
								: Effect.option(fetchDeployFaults(http, new URL(DEPLOY_FAULTS_PATH, target.deploy)))
							if (Option.isSome(found)) {
								yield* Ref.set(deployDownSince, Option.none())
								return {deploy: found, deployDown: Option.none<DateTime.Utc>()}
							}
							const since = yield* Ref.modify(deployDownSince, before => {
								const at = Option.getOrElse(before, Function.constant(now))
								return Tuple.make(at, Option.some(at))
							})
							return {
								deploy: Option.none<ActiveFaults>(),
								deployDown: pipe(since, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(Duration.minutes(2)))
									? Option.some(since)
									: Option.none<DateTime.Utc>()
							}
						})
					})
					return layerNotifications({
						access: 'admin',
						cooldown: '30 minutes',
						every: '1 minute',
						// An alert waits for no count of the runs the screen draws.
						read: Effect.map(
							Effect.all([asTelemetryError(telemetry.incidents), DateTime.now, deployStatus], {
								concurrency: 'unbounded'
							}),
							found => scopeNotices(found[0], found[1], found[2].deploy, found[2].deployDown)
						),
						when: health.turned
					})
				})
			),
			batteryHttp,
			ingestionHttp,
			layerWidget(
				widgetOf(FigureScene),
				Effect.map(Health, health =>
					Effect.map(health.apps, apps => {
						const runs = Number.sumAll(Array.map(apps, Struct.get('runs')))
						return figureWidget(Array.map(apps, Struct.get('tile')), {
							figure: compactCountFormat.format(runs),
							words: nounOf(runs, 'run', 'runs')
						})
					})
				),
				'admin'
			),
			layerRpc({group: WallRpcs.admin, handlers}),
			layerMcp({
				access: {
					check_apps: 'admin',
					list_operations: 'admin',
					measure_latency: 'admin',
					search_logs: 'admin',
					search_traces: 'admin',
					show_trace: 'admin'
				},
				handlers: Layer.mergeAll(healthToolHandlers, searchToolHandlers, traceAppHandlers),
				instructions:
					'check_apps says which apps are fine, odd or broken, as Scope’s own screen does; list_operations has every route and show_trace opens one run by its trace id. measure_latency counts one step and how it ended, search_traces finds single requests and search_logs log lines, also those outside a trace. Counts are of what is kept: a round an app runs for itself and a handshake between apps are sent only when they changed something, warned, failed, or were slow or large, as is everything Scope’s server does; a route that failed keeps every run until it is shown solved.',
				toolkit
			})
		),
		layerServices
	)
})
