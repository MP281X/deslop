import {
	Array,
	Context,
	DateTime,
	Effect,
	Layer,
	Number,
	Option,
	Schema,
	Stream,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {SqlClient} from 'effect/sql'

import {Wall} from '@deslop/components/wall'
import type {TileActionId, TileId} from '@deslop/components/wall'
import {WallError} from '@deslop/runtime/shared/wall'

import {repairAgent} from './agent.ts'
import {appsOf, wallOf} from './apps.ts'
import type {AppHealth} from './apps.ts'

import {routeIncidents} from '#telemetry/notifications.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

function toWallError(cause: unknown) {
	return WallError.make({cause: Option.some(cause), message: 'The telemetry storage could not be read.'})
}

// How every app stands, worked out once for the web, the iPhone and the tool.
export class Health extends Context.Service<Health>()('@deslop/scope/health/server/Health', {
	make: Effect.gen(function* () {
		const agent = yield* repairAgent
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		const presses = yield* SubscriptionRef.make(0)
		const apps = yield* pipe(
			telemetry.day,
			Stream.mapEffect(frame =>
				Effect.gen(function* () {
					const routes = yield* Effect.provideService(routeIncidents, SqlClient.SqlClient, sql)
					return appsOf(frame, routes, yield* DateTime.now)
				})
			),
			Stream.share({capacity: 1, idleTimeToLive: '1 minute', replay: 1, strategy: 'sliding'})
		)
		const newest = Effect.map(Stream.runHead(apps), Option.getOrElse(Array.empty<AppHealth>))
		return {
			// A tile offers one thing: an agent to repair what broke it.
			act: Effect.fn('Health.act')(function* (press: {readonly action: TileActionId; readonly tile: TileId}) {
				const found = Array.findFirst(yield* Effect.mapError(newest, toWallError), app => app.tile.id === press.tile)
				yield* Option.match(Option.all({agent, app: found, incident: Option.flatMap(found, Struct.get('incident'))}), {
					onNone: () => WallError.make({message: 'It is no longer failing.'}),
					onSome: broken => broken.agent.ask(broken.app.tile.name, broken.incident)
				})
				yield* SubscriptionRef.update(presses, Number.increment)
			}),
			newest: asTelemetryError(newest),
			watch: apps.pipe(
				Stream.zipLatestWith(SubscriptionRef.changes(presses), found =>
					wallOf(found, Option.map(agent, Struct.get('asked')))
				),
				Stream.changesWith(Schema.toEquivalence(Wall)),
				Stream.mapError(toWallError),
				Stream.withSpan('Health.watch', {attributes: {'rpc.stream': true}})
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
