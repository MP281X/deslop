import {Array, Context, Effect, HashSet, Layer, Option, Redacted, Schema} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'
import {AuthError, UserId, asAuthError} from '@deslop/runtime/shared/auth'
import type {Admin} from '@deslop/runtime/shared/auth'

import {RequestDevice} from './contract.ts'

import {adminIds, People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'

export class Alerts extends Context.Service<Alerts>()('@deslop/auth/alerts/server/Alerts', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const apns = yield* Apns
		const sessions = yield* Sessions
		const owners = HashSet.fromIterable(Array.map(yield* adminIds, id => UserId.make(`github:${id}`)))
		const register = SqlSchema.void({
			Request: RequestDevice.insert,
			execute: device =>
				sql`INSERT INTO ${sql(RequestDevice.table)} ${sql.insert(device)} ON CONFLICT(token) DO UPDATE SET owner = excluded.owner, session = excluded.session`
		})
		const targets = SqlSchema.findAll({
			Request: Schema.Void,
			Result: RequestDevice,
			execute: () => sql`SELECT * FROM ${sql(RequestDevice.table)}`
		})
		return {
			pending: Effect.fn('Alerts.pending')(
				function* (person: UserId) {
					if (!apns.enabled) return
					const devices = Array.filter(yield* targets(), target => HashSet.has(owners, target.owner))
					const active = yield* sessions.active(Array.getSomes(Array.map(devices, target => target.session)))
					for (const target of devices) {
						if (Option.isNone(target.session) || Option.exists(target.session, id => Array.contains(active, id))) {
							if (
								ApnsAnswer.isAnyOf(['DeadToken'])(
									yield* apns.sendToDevice(
										{bundle: 'xyz.mp281x.auth', token: target.token},
										'alert',
										{
											aps: {
												alert: {body: 'Someone is waiting for approval.', title: 'Access requested'},
												sound: 'default'
											},
											body: {person}
										},
										10,
										person
									)
								)
							) {
								yield* sql`DELETE FROM ${sql(RequestDevice.table)} WHERE token = ${Redacted.value(target.token)}`
							}
						}
					}
				},
				Effect.ignore({log: 'Warn', message: 'Access request notification could not be delivered'})
			),
			register: Effect.fn('Alerts.register')(function* (
				admin: Admin,
				token: Redacted.Redacted<ApnsToken>,
				secret: Option.Option<string>
			) {
				const session = yield* Option.match(secret, {
					onNone: () => Effect.succeedNone,
					onSome: value => sessions.current(value, 'verify')
				})
				if (Option.isSome(secret) && !Option.exists(session, row => row.userId === admin.id)) {
					return yield* AuthError.make({error: 'access_denied', message: 'Sign in again to register notifications.'})
				}
				yield* register({owner: admin.id, session: Option.map(session, row => row.id), token})
			}, asAuthError('Could not register notifications'))
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(Alerts, Alerts.make), People.migrations)
}
