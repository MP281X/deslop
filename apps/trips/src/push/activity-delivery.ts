import {Effect, Option, Schema} from 'effect'

import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {ApnsAnswer, ApnsError, ApnsToken} from '@deslop/runtime/shared/apns'

type Channel = typeof Channel.Type
const Channel = Schema.Struct({bundle: Schema.String, channel: Schema.String})

// This is the same outcome as a gone channel for the activity and retirement workers: no push, and nothing to retry.
const retired = ApnsAnswer.cases.ChannelGone.make({channel: Option.none(), reason: Option.none(), status: 410})

export const activityDelivery = Effect.fnUntraced(function* (
	apns: Apns['Service'],
	prune: Effect.Effect<void, SqlError.SqlError | Schema.SchemaError>
) {
	const sql = yield* SqlClient.SqlClient
	const starter = SqlSchema.findOneOption({
		Request: Schema.Struct({bundle: Schema.String, token: Schema.RedactedFromValue(ApnsToken)}),
		Result: Schema.Struct({phone: Schema.String}),
		execute: target => sql`
			SELECT phone FROM devices
			WHERE token = ${target.token} AND bundle = ${target.bundle} AND kind = 'start' AND registeredAt IS NOT NULL
		`
	})
	const broadcastTarget = SqlSchema.findOneOption({
		Request: Channel.mapFields(fields => ({...fields, end: Schema.Boolean})),
		Result: Channel,
		execute: request => {
			if (request.end) {
				return sql`
					SELECT bundle, channel FROM retirements
					WHERE bundle = ${request.bundle} AND channel = ${request.channel} AND props IS NOT NULL
				`
			}
			return sql`
					SELECT bundle, channel FROM activities
					WHERE bundle = ${request.bundle} AND channel = ${request.channel} AND endedAt IS NULL
						AND EXISTS (
							SELECT 1 FROM devices WHERE devices.bundle = activities.bundle AND devices.phone = activities.phone
								AND registeredAt IS NOT NULL
						)
				`
		}
	})
	// Do not dispatch on a round's snapshot: Apple may have held a previous send or a channel creation.
	const authorized = Effect.fnUntraced(
		function* <A>(lookup: Effect.Effect<Option.Option<A>, SqlError.SqlError | Schema.SchemaError>) {
			yield* prune
			return Option.isSome(yield* lookup)
		},
		// oxlint-disable-next-line @deslop/coding-standards/recover-named-failures -- The SQL failure can carry the device token.
		Effect.mapError(() => ApnsError.make({message: 'Live Activity targets could not be read.'}))
	)

	return Apns.of({
		...apns,
		broadcast: Effect.fnUntraced(function* (bundle, id, aps, priority, now) {
			if (!(yield* authorized(broadcastTarget({bundle, channel: id, end: aps['event'] === 'end'})))) return retired
			return yield* apns.broadcast(bundle, id, aps, priority, now)
		}),
		startActivity: Effect.fnUntraced(function* (target, leg, channel, body) {
			if (!(yield* authorized(starter(target)))) return retired
			return yield* apns.startActivity(target, leg, channel, body)
		})
	})
})
