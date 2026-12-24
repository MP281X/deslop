import {Array, Context, DateTime, Effect, Layer, Option, Schema, Stream, Struct, pipe} from 'effect'

import {SqlClient} from 'effect/sql'

import {Wall} from '@deslop/components/wall'
import {WallError} from '@deslop/runtime/shared/wall'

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
			watch: apps.pipe(
				Stream.map(found => Wall.make({tiles: Array.map(found, Struct.get('tile'))})),
				Stream.changesWith(Schema.toEquivalence(Wall)),
				Stream.mapError(cause =>
					WallError.make({cause: Option.some(cause), message: 'The telemetry storage could not be read.'})
				),
				Stream.withSpan('Health.watch', {attributes: {'rpc.stream': true}})
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
