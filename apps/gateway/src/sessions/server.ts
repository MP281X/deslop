import {
	Array,
	Clock,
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
import type {IdentifyPurpose, SessionsAsked, UserId} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'

import {CookieSession, FoundSession} from './contract.ts'
import {sessionsMigrations} from './migrations.ts'

import {ownerId} from '#github/server.ts'
import type {AppCall} from '#machine/server.ts'
import {peopleMigrations} from '#people/migrations.ts'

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

const LEASE = Duration.days(IDLE_DAYS)

// How many browsers anyone but the owner may have signed in: one more signs out the oldest.
const MOST = 20

// The browsers signed in at Gateway, the owner's and those of the people who asked or were approved. Whoever reads or ends one names whose it is.
export class Sessions extends Context.Service<Sessions>()('@deslop/gateway/sessions/server/Sessions', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const digest = yield* Digest.Digest
		const random = yield* SecureRandom.SecureRandom
		const owner = yield* ownerId
		const table = sql(CookieSession.table)
		// Whose sessions still open something.
		const isLetIn = sql`(userId = ${owner} OR EXISTS (SELECT 1 FROM people WHERE people.id = userId AND standing = 'user'))`
		const changed = sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['sessions'])))
		const ended = yield* PubSub.sliding<void>(1)
		// Said once the change is committed, so an app that asks right after hears the new answer.
		const tell = Effect.andThen(changed, sql.afterCommit(Effect.asVoid(PubSub.publish(ended, undefined))))
		const insert = SqlSchema.void({
			Request: CookieSession.insert,
			execute: row => sql`INSERT INTO ${table} ${sql.insert(row)}`
		})
		const findMark = SqlSchema.findOneOption({
			Request: Schema.Struct({id: SessionId, now: Schema.Int}),
			Result: Schema.Struct({mark: Schema.OptionFromNullOr(Schema.String)}),
			execute: asked =>
				sql`SELECT mark FROM ${table} WHERE id = ${asked.id} AND userId = ${owner} AND expiresAt > ${asked.now}`
		})
		// Expired sessions already disappear at their cutoff; the sweep only reclaims their rows.
		yield* everySoOften(
			'Sessions.sweep',
			{every: '1 hour', failed: 'Expired sessions could not be deleted'},
			Clock.currentTimeMillis.pipe(
				Effect.flatMap(now => sql`DELETE FROM ${table} WHERE expiresAt <= ${now} RETURNING id`),
				Effect.map(Array.isReadonlyArrayNonEmpty)
			)
		)
		return {
			// Which sessions are still live, answered only to an app on this machine: from a person's copy of it, only theirs, whoever its phone was when it registered there.
			active: Effect.fn('Sessions.active')(function* (_app: AppCall, asked: SessionsAsked) {
				const now = yield* Clock.currentTimeMillis
				const theirs = Option.match(asked.person, {onNone: () => sql`1`, onSome: id => sql`userId = ${id}`})
				return Array.map(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({id: SessionId}),
						execute: () =>
							sql`SELECT id FROM ${table} WHERE id IN ${sql.in(asked.sessions)} AND ${theirs} AND ${isLetIn} AND expiresAt > ${now}`
					})(),
					Struct.get('id')
				)
			}, asAuthError('Cannot read active sessions')),
			// That a session ended, told only to an app on this machine: said first, once it listens, then an empty line every 20 seconds as a sign of life.
			changes: (_app: AppCall) =>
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
			create: Effect.fn('Sessions.create')(
				function* (signed: {
					readonly address: Option.Option<string>
					readonly browser: string
					readonly mark: Option.Option<string>
					readonly name: string
					// Handed over in an address, so it lasts a minute unless the app it was made for uses it.
					readonly unclaimed: boolean
					readonly userId: UserId
				}) {
					const secret = Base64Url.encode(yield* random.randomBytes(32))
					const now = yield* DateTime.now
					yield* insert({
						...Struct.omit(signed, ['unclaimed']),
						activeHours: 1,
						createdAt: now,
						expiresAt: DateTime.addDuration(now, signed.unclaimed ? Duration.minutes(1) : LEASE),
						id: yield* sessionIdOf(digest, secret),
						lastActivityAt: Option.some(now)
					})
					if (signed.userId !== owner) {
						const over = yield* sql`DELETE FROM ${table} WHERE userId = ${signed.userId} AND id NOT IN (
						SELECT id FROM ${table} WHERE userId = ${signed.userId} ORDER BY createdAt DESC, rowid DESC LIMIT ${MOST})
						RETURNING id`
						if (Array.isReadonlyArrayNonEmpty(over)) yield* tell
					}
					yield* changed
					return secret
				},
				sql.withTransaction,
				asAuthError('Cannot create the session')
			),
			// The session a secret opens, whoever it is of. Its lease starts over unless this is a glance, and a use counts as its latest activity.
			current: Effect.fn('Sessions.current')(function* (secret: string, purpose: IdentifyPurpose) {
				const id = yield* sessionIdOf(digest, secret)
				const now = yield* Clock.currentTimeMillis
				const passed = sql`(${Math.floor(now / HOUR)} - coalesce(lastActivityAt, 0) / ${sql.literal(`${HOUR}`)})`
				const active =
					purpose === 'use'
						? sql`, lastActivityAt = max(coalesce(lastActivityAt, 0), ${now}),
									activeHours = iif(${passed} >= 24, 1, ((activeHours << max(${passed}, 0)) | 1) & ${DAY_BITS})`
						: sql``
				// That of someone who waits lasts from when they signed in, however often it asks, and anyone else's ends as it would have.
				const lease = sql.literal(`${Duration.toMillis(LEASE)}`)
				const expiry =
					purpose === 'glance'
						? sql`expiresAt`
						: sql`max(expiresAt, CASE WHEN ${isLetIn} THEN ${now} + ${lease}
							WHEN EXISTS (SELECT 1 FROM people WHERE people.id = userId) THEN createdAt + ${lease} ELSE 0 END)`
				const found = yield* SqlSchema.findOneOption({
					Request: Schema.Void,
					Result: FoundSession,
					execute: () => sql`UPDATE ${table} SET expiresAt = ${expiry}${active}
								WHERE id = ${id} AND expiresAt > ${now}
								RETURNING name, userId, (SELECT standing FROM people WHERE people.id = userId) AS standing`
				})()
				// A check changes nothing the wall shows, and every open page makes one.
				if (Option.isSome(found) && purpose === 'use') yield* changed
				return found
			}, asAuthError('Cannot read the session')),
			// Signs somebody out everywhere, part of whatever takes their access.
			drop: Effect.fn('Sessions.drop')(function* (id: UserId) {
				yield* sql`DELETE FROM ${table} WHERE userId = ${id}`
				yield* tell
			}),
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
			// The browsers someone has signed in now, the newest first; `secret` is the asking one's own.
			list: Effect.fn('Sessions.list')(function* (person: UserId, secret: Option.Option<string>) {
				const now = yield* Clock.currentTimeMillis
				const own = yield* Effect.transposeOption(Option.map(secret, value => sessionIdOf(digest, value)))
				return Array.map(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: CookieSession,
						execute: () =>
							sql`SELECT * FROM ${table} WHERE userId = ${person} AND expiresAt > ${now} ORDER BY createdAt DESC`
					})(),
					session => ({current: Option.contains(own, session.id), session})
				)
			}, asAuthError('Cannot list sessions')),
			// Says which device a session is on.
			mark: Effect.fn('Sessions.mark')(function* (secret: string, mark: string) {
				yield* sql`UPDATE ${table} SET mark = ${mark} WHERE id = ${yield* sessionIdOf(digest, secret)}`
			}, asAuthError('Cannot mark the session')),
			// What was said so, where it is the owner's and still stands.
			markOf: Effect.fn('Sessions.markOf')(function* (secret: string) {
				const id = yield* sessionIdOf(digest, secret)
				return yield* findMark({id, now: yield* Clock.currentTimeMillis})
			}, asAuthError('Cannot read the session')),
			// Ends a session of somebody's, and fails when they have no such one.
			remove: Effect.fn('Sessions.remove')(
				function* (person: UserId, id: string) {
					if (
						Array.isReadonlyArrayEmpty(
							yield* sql`DELETE FROM ${table} WHERE id = ${id} AND userId = ${person} RETURNING id`
						)
					) {
						return yield* answered(AuthError.make({message: 'This browser was already signed out.', reason: 'Invalid'}))
					}
					yield* tell
				},
				sql.withTransaction,
				asAuthError('Cannot sign out the session; no changes committed')
			),
			// Says that someone's access changed, so every app asks again who it has.
			tell
		}
	})
}) {
	static readonly migrations = sessionsMigrations

	static readonly layer = Layer.provide(
		Layer.effect(this, this.make),
		Layer.merge(Sessions.migrations, peopleMigrations)
	)
}
