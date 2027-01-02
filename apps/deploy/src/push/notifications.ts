import type {FileSystem, Path} from 'effect'
import {Effect, Layer, Option, Predicate, Redacted, Struct} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {isApp, machineKey} from '@deslop/runtime/server/machine'
import {layerNotifications} from '@deslop/runtime/server/notifications'
import {Origins} from '@deslop/runtime/server/origins'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'
import {ActiveFaults, DEPLOY_FAULTS_PATH} from '@deslop/runtime/shared/faults'

import {deployAlerts} from './policy.ts'

import {MachineHealth} from '#health/server.ts'

const readAlerts = Effect.fnUntraced(function* (health: MachineHealth['Service']) {
	const [pressure, found] = yield* Effect.all([health.pressure, health.current], {concurrency: 'unbounded'})
	return deployAlerts({...pressure, crashes: yield* Effect.fromResult(found.loops)})
})

// Machine-only active-faults read for Scope; open locally when no domain is configured.
export const faultsHttp = layerHttp(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const origins = yield* Origins
		const key = Effect.provideContext(machineKey, yield* Effect.context<FileSystem.FileSystem | Path.Path>())
		return [
			route.guest(
				'GET',
				DEPLOY_FAULTS_PATH,
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					if (
						Option.isSome(origins.domain) &&
						!Option.exists(
							yield* key,
							found =>
								isApp(request.headers, found) ||
								(Predicate.isUndefined(request.headers[CLIENT_HEADER]) &&
									request.headers['authorization'] === `Bearer ${Redacted.value(found)}`)
						)
					) {
						return HttpServerResponse.empty({status: 403})
					}
					return yield* Effect.matchEffect(readAlerts(health), {
						onFailure: () => Effect.succeed(HttpServerResponse.empty({status: 503})),
						onSuccess: found =>
							HttpServerResponse.schemaJson(ActiveFaults)(found.faults).pipe(
								Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store')),
								Effect.catchTag('HttpBodyError', () => Effect.succeed(HttpServerResponse.empty({status: 503})))
							)
					})
				})
			)
		]
	})
)

// Crash loops, down apps and RAM/disk pressure, plus the machine-only active-faults read for Scope.
export const deployNotifications = Layer.mergeAll(
	Layer.unwrap(
		Effect.map(MachineHealth, health =>
			layerNotifications({
				access: 'admin',
				cooldown: '30 minutes',
				every: '30 seconds',
				read: Effect.map(readAlerts(health), Struct.get('notices'))
			})
		)
	),
	faultsHttp
)
