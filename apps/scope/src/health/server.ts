import {Array, Context, DateTime, Effect, Layer, Option, Stream, pipe} from 'effect'

import {SqlClient} from 'effect/sql'

import {watchTiles} from '@deslop/runtime/shared/wall'

import {appsOf} from './apps.ts'
import type {AppHealth} from './apps.ts'

import {routeIncidents} from '#telemetry/notifications.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// How every app stands, worked out once for the web, the iPhone and the tool.
export class Health extends Context.Service<Health>()('@deslop/scope/health/server/Health', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const apps = yield* pipe(
			(yield* Telemetry).day,
			Stream.mapEffect(frame =>
				Effect.gen(function* () {
					const routes = yield* Effect.provideService(routeIncidents, SqlClient.SqlClient, sql)
					return appsOf(frame, routes, yield* DateTime.now)
				})
			),
			// Held only while someone watches: kept any longer, a read that failed would replay to whoever asks again.
			Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
		)
		return {
			newest: asTelemetryError(Effect.map(Stream.runHead(apps), Option.getOrElse(Array.empty<AppHealth>))),
			watch: watchTiles(apps, 'The telemetry storage could not be read.')
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
