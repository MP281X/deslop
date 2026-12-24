import {Context, DateTime, Effect, Layer, Stream} from 'effect'

import {SqlClient} from 'effect/sql'

import {watchTiles} from '@deslop/runtime/shared/wall'

import {appsOf} from './apps.ts'

import {routeIncidents} from '#telemetry/notifications.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// How every app stands, worked out once for the web, the iPhone and the tool.
export class Health extends Context.Service<Health>()('@deslop/scope/health/server/Health', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		const apps = Effect.gen(function* () {
			const routes = yield* Effect.provideService(routeIncidents, SqlClient.SqlClient, sql)
			return appsOf(yield* telemetry.day, routes, yield* DateTime.now)
		})
		return {
			newest: asTelemetryError(apps),
			watch: watchTiles(
				Stream.mapEffect(Stream.tick('24 seconds'), () => apps),
				'The telemetry storage could not be read.'
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
