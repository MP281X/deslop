import {
	Array,
	Context,
	DateTime,
	Effect,
	Exit,
	HashMap,
	Layer,
	Option,
	PubSub,
	Schema,
	Stream,
	Struct,
	Tuple
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Wall} from '@deslop/components/wall'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'
import {watchWall} from '@deslop/runtime/shared/wall'

import {appsOf, squaresOf} from './apps.ts'
import {AppChoice} from './contract.ts'

import {readIncidents} from '#telemetry/notifications.ts'
import {appOf} from '#telemetry/senders.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// How every app stands, worked out once for the web, the iPhone and the tool.
export class Health extends Context.Service<Health>()('@deslop/scope/health/server/Health', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		const incidents = Effect.provideService(readIncidents, SqlClient.SqlClient, sql)
		const read = Effect.gen(function* () {
			const told = yield* incidents
			const now = yield* DateTime.now
			const week = yield* telemetry.week
			const day = yield* telemetry.day
			const apps = appsOf(day, told, now)
			return {
				apps,
				routes: told.routes,
				wall: Wall.make({
					squares: Option.some(squaresOf(week, told.incidents, now)),
					tiles: Array.map(apps, Struct.get('tile'))
				})
			}
		})
		// How they stood last, renewed whether or not anyone looks, so opening Scope and its widget wait for no read.
		const stands = yield* PubSub.sliding<Exit.Exit<Effect.Success<typeof read>, Effect.Error<typeof read>>>({
			capacity: 1,
			replay: 1
		})
		yield* everySoOften(
			'Health.look',
			{every: '24 seconds', failed: 'How the apps stand could not be read'},
			Effect.exit(read).pipe(
				Effect.tap(found => PubSub.publish(stands, found)),
				Effect.flatten,
				Effect.as(false)
			)
		)
		const latest = Effect.flatMap(
			Stream.runHead(Stream.fromPubSub(stands)),
			Option.match({onNone: () => read, onSome: last => (Exit.isSuccess(last) ? last : read)})
		)
		// The newest step or log line kept of each app, whichever of its sides sent it.
		const findLastEvents = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({app: AppChoice, lastEvent: DateTimeUtcFromFiniteMillis}),
			execute: () => sql`
				SELECT ${appOf(sql, sql`service`)} AS app, max(max(
					coalesce((SELECT start FROM spans WHERE resource = resources.id ORDER BY start DESC LIMIT 1), 0),
					coalesce((SELECT time FROM logs WHERE resource = resources.id ORDER BY time DESC LIMIT 1), 0)
				)) AS lastEvent
				FROM resources WHERE app IN ${sql.in(AppChoice.literals)} GROUP BY app HAVING lastEvent > 0
			`
		})
		return {
			apps: asTelemetryError(Effect.map(latest, Struct.get('apps'))),
			newest: asTelemetryError(
				Effect.gen(function* () {
					const lastEvents = HashMap.fromIterable(
						Array.map(yield* findLastEvents(), event => Tuple.make(event.app, event.lastEvent))
					)
					return Array.map(appsOf(yield* telemetry.day, yield* incidents, yield* DateTime.now), found => ({
						...found,
						lastEvent: HashMap.get(lastEvents, found.app)
					}))
				})
			),
			routes: asTelemetryError(Effect.map(latest, Struct.get('routes'))),
			wall: asTelemetryError(Effect.map(read, Struct.get('wall'))),
			watch: watchWall(
				// Whoever finds the last look failed looks again.
				Stream.mapEffect(Stream.fromPubSub(stands), last =>
					Effect.map(Exit.isSuccess(last) ? last : read, Struct.get('wall'))
				),
				'The telemetry storage could not be read.'
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
