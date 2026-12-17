import {Array, Clock, Effect, Option, Predicate, Schema, Struct} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest, HttpClientResponse} from 'effect/http'
import type {HttpClient} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Origins} from '@deslop/runtime/server/origins'
import {SessionId} from '@deslop/runtime/shared/auth'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {PushError} from './contract.ts'

export type SessionIds = typeof SessionIds.Type
export const SessionIds = Schema.Array(SessionId)

export const pushSessions = Effect.gen(function* () {
	const issuer = Option.map((yield* Origins).domain, Struct.get('gateway'))
	const http = yield* Effect.context<HttpClient.HttpClient>()
	const digest = yield* Digest.Digest
	const sql = yield* SqlClient.SqlClient
	const sessions = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({sessionId: SessionId}),
		execute: () => sql`SELECT DISTINCT sessionId FROM devices WHERE sessionId IS NOT NULL`
	})
	const active = Effect.fnUntraced(
		function* (ids: readonly SessionId[]) {
			const url = Option.getOrUndefined(Option.map(issuer, origin => new URL('/api/sessions/active', origin).href))
			if (Predicate.isUndefined(url) || Array.isReadonlyArrayEmpty(ids)) return ids
			return yield* Effect.provideContext(
				fetchDecoded(
					yield* HttpClientRequest.bodyJson(HttpClientRequest.post(url), ids),
					response =>
						Effect.flatMap(HttpClientResponse.filterStatusOk(response), HttpClientResponse.schemaBodyJson(SessionIds)),
					'10 seconds'
				),
				http
			)
		},
		Effect.mapError(cause =>
			PushError.make({cause: Option.some(cause), message: 'Gateway could not verify the push sessions.'})
		)
	)

	return {
		bind: Effect.fnUntraced(function* (secret: Option.Option<string>) {
			const credential = Option.getOrUndefined(secret)
			if (Option.isNone(issuer) || Predicate.isUndefined(credential)) return Option.none<SessionId>()
			const id = SessionId.make(
				Base64Url.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(credential)))
			)
			if (!Array.contains(yield* active([id]), id)) {
				return yield* PushError.make({message: 'Sign in again to register this device.'})
			}
			return Option.some(id)
		}),
		prune: Effect.gen(function* () {
			const ids = Array.map(yield* sessions(), Struct.get('sessionId'))
			// During a Gateway outage, keep the last known targets. A refusal already seen was removed from SQL.
			const revoked = Option.match(yield* Effect.option(active(ids)), {
				onNone: () => [],
				onSome: checked => Array.difference(ids, checked)
			})
			if (Array.isReadonlyArrayEmpty(revoked)) return
			yield* sql.withTransaction(
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis
					// Other tokens of the same phone can have been registered under a new session.
					const lost = sql`
					EXISTS (SELECT 1 FROM devices WHERE bundle = activities.bundle AND phone = activities.phone
						AND sessionId IN ${sql.in(revoked)})
					AND NOT EXISTS (SELECT 1 FROM devices WHERE bundle = activities.bundle AND phone = activities.phone
						AND registeredAt IS NOT NULL AND (sessionId IS NULL OR sessionId NOT IN ${sql.in(revoked)}))
				`
					// Delete the channel through the existing retirement worker, with no final push to the phone.
					yield* sql`
					UPDATE retirements SET props = NULL WHERE channel IN (SELECT channel FROM activities WHERE ${lost})
				`
					yield* sql`
					INSERT INTO retirements (bundle, channel, props, retiredAt)
					SELECT bundle, channel, NULL, ${now} FROM activities WHERE endedAt IS NULL AND ${lost}
					ON CONFLICT (channel) DO NOTHING
				`
					yield* sql`DELETE FROM activities WHERE ${lost}`
					yield* sql`DELETE FROM devices WHERE sessionId IN ${sql.in(revoked)}`
				})
			)
		})
	}
})
