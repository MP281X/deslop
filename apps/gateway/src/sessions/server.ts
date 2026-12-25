import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Option,
	PubSub,
	Schema,
	Stream,
	Struct
} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {sessionIdOf} from '@deslop/runtime/server/auth'
import {hearing} from '@deslop/runtime/server/changes'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {AuthError, ENDED, IDLE_DAYS, SessionId, asAuthError} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'

import {CookieSession} from './contract.ts'
import {sessionsMigrations} from './migrations.ts'

import {ownerId} from '#github/server.ts'
import type {Machine} from '#tailnet/server.ts'

const HOUR = 3_600_000

// An app that misses two takes its connection for dead.
const SIGN_OF_LIFE = Duration.seconds(20)
// A bit for each hour of a day.
const DAY_BITS = 0xff_ff_ff

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly sessions: never
	}
}

// The lease still ends at exactly thirty days after the last accepted check.
function cutoff(now: DateTime.Utc) {
	return DateTime.toEpochMillis(DateTime.subtract(now, {days: IDLE_DAYS}))
}

// The browsers signed in at Gateway. Every read and write but `current` touches the owner's sessions alone.
export class Sessions extends Context.Service<Sessions>()('@deslop/gateway/sessions/server/Sessions', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const digest = yield* Digest.Digest
		const random = yield* SecureRandom.SecureRandom
		const owner = yield* ownerId
		const table = sql(CookieSession.table)
		const changed = sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['sessions'])))
		const ended = yield* PubSub.sliding<void>(1)
		// Said once the change is committed, so an app that asks right after hears the new answer.
		const tell = Effect.andThen(changed, sql.afterCommit(Effect.asVoid(PubSub.publish(ended, undefined))))
		const insert = SqlSchema.void({
			Request: CookieSession.insert,
			execute: row => sql`INSERT INTO ${table} ${sql.insert(row)}`
		})
		// Expired sessions already disappear at their cutoff; the sweep only reclaims their rows.
		yield* everySoOften(
			'Sessions.sweep',
			{every: '1 hour', failed: 'Expired sessions could not be deleted'},
			DateTime.now.pipe(
				Effect.flatMap(now => sql`DELETE FROM ${table} WHERE lastSeenAt <= ${cutoff(now)} RETURNING id`),
				Effect.map(Array.isReadonlyArrayNonEmpty)
			)
		)
		return {
			// Which sessions are still live, answered only to an app on this machine.
			active: Effect.fn('Sessions.active')(function* (_machine: Machine, ids: readonly SessionId[]) {
				const since = cutoff(yield* DateTime.now)

				return Array.map(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({id: SessionId}),
						execute: () =>
							sql`SELECT id FROM ${table} WHERE id IN ${sql.in(ids)} AND userId = ${owner} AND lastSeenAt > ${since}`
					})(),
					Struct.get('id')
				)
			}, asAuthError('Cannot read active sessions')),
			// That a session ended, told only to an app on this machine: said first, once it listens, then an empty line every 20 seconds as a sign of life.
			changes: (_machine: Machine) =>
				PubSub.subscribe(ended).pipe(
					Effect.map(heard =>
						Stream.tick(SIGN_OF_LIFE).pipe(
							Stream.drop(1),
							Stream.map(Function.constant('')),
							Stream.merge(Stream.map(Stream.fromSubscription(heard), Function.constant(ENDED))),
							Stream.prepend([ENDED])
						)
					),
					Stream.unwrap
				),
			create: Effect.fn('Sessions.create')(function* (signed: {
				readonly address: Option.Option<string>
				readonly browser: string
				readonly name: string
				// Handed over in an address, so it lasts a minute unless the app it was made for uses it.
				readonly unclaimed: boolean
			}) {
				const secret = Base64Url.encode(yield* random.randomBytes(32))
				const now = yield* DateTime.now
				yield* insert({
					...Struct.omit(signed, ['unclaimed']),
					activeHours: 1,
					createdAt: now,
					id: yield* sessionIdOf(digest, secret),
					lastActivityAt: Option.some(now),
					lastSeenAt: signed.unclaimed ? DateTime.add(now, {days: -IDLE_DAYS, minutes: 1}) : now,
					userId: owner
				})
				yield* changed
				return secret
			}, asAuthError('Cannot create the session')),
			// The session a secret opens, whoever it is of. Its lease starts over unless this is a glance, and a use counts as its latest activity.
			current: Effect.fn('Sessions.current')(function* (secret: string, purpose: IdentifyPurpose) {
				const id = yield* sessionIdOf(digest, secret)
				const at = yield* DateTime.now
				const now = DateTime.toEpochMillis(at)
				const passed = sql`(${Math.floor(now / HOUR)} - coalesce(lastActivityAt, 0) / ${sql.literal(`${HOUR}`)})`
				const active =
					purpose === 'use'
						? sql`, lastActivityAt = max(coalesce(lastActivityAt, 0), ${now}),
									activeHours = iif(${passed} >= 24, 1, ((activeHours << max(${passed}, 0)) | 1) & ${DAY_BITS})`
						: sql``
				// Someone else's, from before, runs out however often it asks.
				const seen =
					purpose === 'glance' ? sql`lastSeenAt` : sql`iif(userId = ${owner}, max(lastSeenAt, ${now}), lastSeenAt)`
				const found = yield* SqlSchema.findOneOption({
					Request: Schema.Void,
					Result: CookieSession,
					execute: () => sql`UPDATE ${table} SET lastSeenAt = ${seen}${active}
								WHERE id = ${id} AND lastSeenAt > ${cutoff(at)} RETURNING *`
				})()
				// A check changes nothing the wall shows, and every open page makes one.
				if (Option.isSome(found) && purpose === 'use') yield* changed
				return found
			}, asAuthError('Cannot read the session')),
			// The same, for the pages Gateway itself has open.
			ended: hearing(ended),
			forget: Effect.fn('Sessions.forget')(
				function* (secret: string) {
					const id = yield* sessionIdOf(digest, secret)
					if (Array.isReadonlyArrayEmpty(yield* sql`DELETE FROM ${table} WHERE id = ${id} RETURNING id`)) return
					yield* tell
				},
				sql.withTransaction,
				asAuthError('Cannot sign out; no changes committed')
			),
			// The browsers signed in now, the newest first; `secret` is the asking one's own.
			list: Effect.fn('Sessions.list')(function* (secret: Option.Option<string>) {
				const since = cutoff(yield* DateTime.now)
				const own = yield* Effect.transposeOption(Option.map(secret, value => sessionIdOf(digest, value)))
				return Array.map(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: CookieSession,
						execute: () =>
							sql`SELECT * FROM ${table} WHERE userId = ${owner} AND lastSeenAt > ${since} ORDER BY createdAt DESC`
					})(),
					session => ({current: Option.contains(own, session.id), session})
				)
			}, asAuthError('Cannot list sessions')),
			// Ends a session, and fails when it already ended.
			remove: Effect.fn('Sessions.remove')(
				function* (id: string) {
					if (
						Array.isReadonlyArrayEmpty(
							yield* sql`DELETE FROM ${table} WHERE id = ${id} AND userId = ${owner} RETURNING id`
						)
					) {
						return yield* answered(AuthError.make({message: 'This browser was already signed out.', reason: 'Invalid'}))
					}
					yield* tell
				},
				sql.withTransaction,
				asAuthError('Cannot sign out the session; no changes committed')
			)
		}
	})
}) {
	static readonly migrations = sessionsMigrations

	static readonly layer = Layer.provide(Layer.effect(this, this.make), Sessions.migrations)
}
