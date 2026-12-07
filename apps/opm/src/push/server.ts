import {Effect, Option} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Device} from '@deslop/runtime/shared/apns'

import {PushError} from './contract.ts'

export const makePushRegistration = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const saveDevice = SqlSchema.void({
		Request: Device.insert,
		execute: row =>
			sql`INSERT INTO devices ${sql.insert(row)} ON CONFLICT (token) DO UPDATE SET bundle = excluded.bundle, kind = excluded.kind`
	})
	return Effect.fn('Push.register')(function* (device: typeof Device.insert.Type) {
		yield* Effect.mapError(saveDevice(device), cause =>
			PushError.make({cause: Option.some(cause), message: 'The push state could not be saved.'})
		)
	})
})
