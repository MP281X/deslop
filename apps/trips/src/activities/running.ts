import {Array, Effect, Schema} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {ACTIVITY_NAME, Activity, ActivityPropsJson, RunningActivity} from './contract.ts'
import type {ActivityProps, ChannelId} from './contract.ts'

import type {FlightId} from '#flights/contract.ts'
import type {PhoneId, PushBundle} from '#push/contract.ts'
import {asPushReadError} from '#push/server.ts'
import {schemeOf} from '#push/shared.ts'

// What an activity shows, naming the channel the phone tells its activities apart by.
export const contentState = Effect.fn('Running.contentState')(function* (channel: ChannelId, props: ActivityProps) {
	return {channel, name: ACTIVITY_NAME, props: yield* Schema.encodeEffect(ActivityPropsJson)(props)}
})

// The day's link: the phone opens the flight the day is at.
// The Live Activity's tap opens the day at the leg underway or next, with that leg's document open.
export function dayUrl(bundle: string, id: FlightId) {
	return `${schemeOf(bundle)}://day/${id}?ticket=open`
}

// What the server keeps running and updating on one phone's app, for the phone to start again what iOS dropped and end what it no longer updates.
export const runningOn = Effect.fn('Activities.runningOn')(function* (
	sql: SqlClient.SqlClient,
	phone: {bundle: PushBundle; phone: PhoneId}
) {
	return Array.map(
		yield* asPushReadError(
			SqlSchema.findAll({
				Request: Schema.Struct({bundle: Schema.String, phone: Schema.String}),
				Result: Activity,
				execute: row => sql`
				SELECT * FROM ${sql(Activity.table)}
				WHERE bundle = ${row.bundle} AND phone = ${row.phone} AND endedAt IS NULL
					AND EXISTS (
						SELECT 1 FROM devices WHERE devices.bundle = activities.bundle AND devices.phone = activities.phone
							AND kind = 'start' AND registeredAt IS NOT NULL
					)
				ORDER BY startedAt DESC LIMIT 1
			`
			})(phone)
		),
		activity =>
			RunningActivity.make({
				channel: activity.channel,
				name: ACTIVITY_NAME,
				props: activity.props,
				startedAt: activity.startedAt,
				url: dayUrl(activity.bundle, activity.flightId)
			})
	)
})
