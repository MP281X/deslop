import {Array, Effect, Schema} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {ACTIVITY_NAME, Activity} from './contract.ts'
import type {RunningActivity} from './contract.ts'

import type {FlightId} from '#flights/contract.ts'
import type {PhoneId, PushBundle} from '#push/contract.ts'
import {asPushReadError} from '#push/server.ts'
import {schemeOf} from '#push/shared.ts'

// The day's link: the phone opens the flight the day is at.
export function dayUrl(bundle: string, id: FlightId) {
	return `${schemeOf(bundle)}://day/${id}`
}

// What the server keeps running on one phone's app, for the phone to start again what iOS dropped.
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
				SELECT * FROM ${sql(Activity.table)} WHERE bundle = ${row.bundle} AND phone = ${row.phone} AND endedAt IS NULL
			`
			})(phone)
		),
		activity =>
			({
				channel: activity.channel,
				name: ACTIVITY_NAME,
				props: activity.props,
				url: dayUrl(activity.bundle, activity.flightId)
			}) satisfies RunningActivity
	)
})
