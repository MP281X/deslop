import {Array, Effect, Schema} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {ACTIVITY_NAME, Activity, ActivityPropsJson, ChannelId, RunningActivity} from './contract.ts'
import type {ActivityProps} from './contract.ts'

import type {PushBundle} from '#push/contract.ts'
import {asPushReadError} from '#push/server.ts'
import {schemeOf} from '#push/shared.ts'
import {RideId} from '#rides/contract.ts'

// What an activity shows, naming the channel the phone tells its activities apart by.
export const contentState = Effect.fn('Running.contentState')(function* (channel: ChannelId, props: ActivityProps) {
	return {channel, name: ACTIVITY_NAME, props: yield* Schema.encodeEffect(ActivityPropsJson)(props)}
})

// The day's link: the phone opens the ride the day is at.
// The Live Activity's tap opens the day at the leg underway or next, with that leg's document open.
export function dayUrl(bundle: string, id: RideId) {
	return `${schemeOf(bundle)}:///day/${id}?ticket=open`
}

// What the server keeps running and updating on the phone, for the phone to start again what iOS dropped and end what it no longer updates.
export const runningOn = Effect.fn('Activities.runningOn')(function* (
	sql: SqlClient.SqlClient,
	app: {bundle: PushBundle}
) {
	return Array.map(
		yield* asPushReadError(
			SqlSchema.findAll({
				Request: Schema.Struct({bundle: Schema.String}),
				// What it shows is only handed on, as it was stored.
				Result: Schema.Struct({
					bundle: Schema.String,
					channel: ChannelId,
					props: Schema.String,
					rideId: RideId,
					startedAt: Schema.DateTimeUtcFromMillis
				}),
				execute: row => sql`
				SELECT * FROM ${sql(Activity.table)}
				WHERE bundle = ${row.bundle} AND endedAt IS NULL
				ORDER BY startedAt DESC LIMIT 1
			`
			})(app)
		),
		activity =>
			RunningActivity.make({
				channel: activity.channel,
				name: ACTIVITY_NAME,
				props: activity.props,
				startedAt: activity.startedAt,
				url: dayUrl(activity.bundle, activity.rideId)
			})
	)
})
