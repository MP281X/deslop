import {Context, Effect, Layer, Option, Predicate, Redacted, Result, Schema, String, pipe} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Base64Url, Hex} from 'effect/encoding'
import {SqlClient, SqlSchema} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import {GuestCookie, GuestId, asAuthError} from '@deslop/runtime/shared/auth'

import {GuestKey} from './contract.ts'

// The one thing kept about guests, which says nothing of any: without it every browser would be somebody new after a restart.
const guestsMigrations = layerMigrations('guests_migrations', {
	'0001_key': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE guest_key (secret TEXT NOT NULL) STRICT`
		yield* sql`INSERT INTO guest_key (secret) VALUES (lower(hex(randomblob(32))))`
	})
})

function bytesOf(text: string) {
	return new TextEncoder().encode(text)
}

// Guests are browsers with a cookie Gateway signed, and nothing else is known or kept of one. Each app is told another id, from which neither the cookie nor the id in another app can be worked out.
export class Guests extends Context.Service<Guests>()('@deslop/gateway/guests/server/Guests', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const mac = yield* Mac.Mac
		const random = yield* SecureRandom.SecureRandom
		const kept = yield* SqlSchema.findOne({
			Request: Schema.Void,
			Result: GuestKey,
			execute: () => sql`SELECT secret FROM ${sql(GuestKey.table)}`
		})()
		const key = yield* Mac.key(Mac.hmacSha256, yield* pipe(kept.secret, Redacted.value, Hex.decode, Effect.fromResult))
		// Which browser a cookie is of; none for a cookie Gateway never made.
		const nameOf = Effect.fn('Guests.nameOf')(function* (cookie: string) {
			const [name, tag] = String.split(cookie, '.')
			if (Predicate.isUndefined(tag)) return Option.none()
			const signed = Result.getSuccess(Base64Url.decode(tag))
			if (Option.isNone(signed)) return Option.none()
			if (!(yield* mac.verify(key, signed.value, bytesOf(`cookie:${name}`)))) return Option.none()
			return Option.some(name)
		}, asAuthError('Cannot name the guest'))
		return {
			// The guest a cookie is in one app.
			idOf: Effect.fn('Guests.idOf')(function* (app: string, cookie: string) {
				const name = yield* nameOf(cookie)
				if (Option.isNone(name)) return Option.none()
				const id = Hex.encode(yield* mac.sign(key, bytesOf(`guest:${app}:${name.value}`)))
				return Option.some(GuestId.make(String.slice(id, 0, 32)))
			}, asAuthError('Cannot name the guest')),
			// A new guest's cookie.
			invite: Effect.gen(function* () {
				const name = Base64Url.encode(yield* random.randomBytes(16))
				return GuestCookie.make(`${name}.${Base64Url.encode(yield* mac.sign(key, bytesOf(`cookie:${name}`)))}`)
			}).pipe(asAuthError('Cannot make a guest')),
			nameOf
		}
	})
}) {
	static readonly migrations = guestsMigrations

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
