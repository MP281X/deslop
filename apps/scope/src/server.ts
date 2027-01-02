import {Array, DateTime, Duration, Effect, Function, Layer, Number, Option, Ref, Struct, pipe} from 'effect'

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
import {scopeAlerts} from '#telemetry/notifications.ts'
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
					const origins = yield* Origins
					const http = yield* machineClient
					const state = yield* Ref.make<{
						readonly covered: Readonly<Record<string, number>>
						readonly downSince: Option.Option<DateTime.Utc>
					}>({covered: {}, downSince: Option.none()})
					const readDeploy = Option.isSome(origins.domain)
						? fetchDecoded(
								HttpClientRequest.get(`http://127.0.0.1:${DEPLOY_LOCAL_PORT}${DEPLOY_FAULTS_PATH}`),
								okJson(ActiveFaults),
								'2 seconds'
							).pipe(Effect.provideService(HttpClient.HttpClient, http), Effect.withTracerEnabled(false), Effect.option)
						: Effect.succeedNone
					return layerNotifications({
						access: 'admin',
						cooldown: '30 minutes',
						every: '1 minute',
						// An alert waits for no count of the runs the screen draws.
						read: Effect.gen(function* () {
							const [incidents, now, deploy] = yield* Effect.all(
								[asTelemetryError(telemetry.incidents), DateTime.now, readDeploy],
								{concurrency: 'unbounded'}
							)
							const before = yield* Ref.get(state)
							const downSince =
								Option.isSome(origins.domain) && Option.isNone(deploy)
									? Option.orElse(before.downSince, () => Option.some(now))
									: Option.none<DateTime.Utc>()
							const deployDown = Option.filter(downSince, since =>
								pipe(since, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(Duration.minutes(2)))
							)
							const evaluated = scopeAlerts(incidents, now, {covered: before.covered, deploy, deployDown})
							yield* Ref.set(state, {covered: evaluated.covered, downSince})
							return evaluated.notices
						}),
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
