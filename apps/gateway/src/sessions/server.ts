import {
	Array,
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Function,
	Layer,
	Metric,
	Option,
	PubSub,
	Schedule,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {sweepDeletions, undoUntil} from '@deslop/runtime/server/deletions'
import {AccessChange, AuthError, AuthReason, SessionId, asAuthError} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'

import {CookieSession, IDLE_DAYS, ListedSession, RevokedSession} from './contract.ts'
import type {SessionRevoke} from './contract.ts'
import {sessionsMigrations} from './migrations.ts'

import {ownerId} from '#github/server.ts'
import type {Machine} from '#tailnet/server.ts'

// Drop what has expired from the list even when nothing else changes.
const REFRESH = Duration.minutes(1)
// An app that misses two takes its connection for dead.
const SIGN_OF_LIFE = Duration.seconds(20)

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly sessionActivity: never
		readonly sessions: never
	}
}

// The lease still ends at exactly thirty days after the last accepted check.
function cutoff(now: DateTime.Utc) {
	return DateTime.toEpochMillis(DateTime.subtract(now, {days: IDLE_DAYS}))
}

// Each row is read alone, so one that no longer reads is left out of a list, never the whole list with it. Its cookie still opens nothing: signing in reads that one row and refuses.
const readable = Effect.fnUntraced(function* (rows: readonly unknown[]) {
	const read = Array.getSomes(Array.map(rows, row => Schema.decodeUnknownOption(CookieSession)(row)))
	if (read.length < rows.length) {
		yield* Effect.logWarning(`${rows.length - read.length} stored sessions could not be read`)
	}
	return read
})

// Runs what a browser asked for no longer than its session: the moment that ends, so does this, and the browser has to be let in anew. A secret that opens no session holds nothing back.
export function whileOpen<A, E, R>(open: Stream.Stream<boolean, AuthError>, asked: Effect.Effect<A, E, R>) {
	return Effect.flatMap(Deferred.make<void>(), followed =>
		pipe(
			// Followed before the caller is checked, so an end between the two is seen as well.
			Deferred.await(followed),
			Effect.andThen(asked),
			Effect.raceFirst(
				open.pipe(
					Stream.tap(() => Deferred.succeed(followed, undefined)),
					Stream.dropWhile(live => !live),
					Stream.takeWhile(Function.identity),
					Stream.runDrain,
					Effect.andThen(
						AuthError.make({message: 'The session ended; connect again', reason: AuthReason.cases.Unavailable.make({})})
					)
				)
			)
		)
	)
}

// The browsers signed in at Gateway. Every read and write but `current` touches the owner's sessions alone.
export class Sessions extends Context.Service<
	Sessions,
	{
		// Which sessions are still live, answered only to an app on this machine.
		readonly active: (machine: Machine, ids: readonly SessionId[]) => Effect.Effect<readonly SessionId[], AuthError>
		// Which sessions each committed change ended or brought back, told only to an app on this machine: nothing first, once it listens, then nothing every 20 seconds as a sign of life.
		readonly changes: (machine: Machine) => Stream.Stream<Option.Option<AccessChange>>
		readonly create: (signed: {
			readonly address: Option.Option<string>
			readonly browser: string
			readonly name: string
		}) => Effect.Effect<string, AuthError>
		// The session a secret opens, whoever it is of; its lease starts over, and a use counts as its latest activity.
		readonly current: (
			secret: string,
			purpose: IdentifyPurpose
		) => Effect.Effect<Option.Option<CookieSession>, AuthError>
		readonly forget: (secret: string) => Effect.Effect<void, AuthError>
		// Whether this secret opens a session: now, and again after any session changes.
		readonly open: (secret: string) => Stream.Stream<boolean, AuthError>
		// Ends a session for good, with no Undo.
		readonly remove: (id: string) => Effect.Effect<void, AuthError>
		// Undoes the revoke it names, only while nothing else has ended the session.
		readonly restore: (undone: SessionRevoke) => Effect.Effect<void, AuthError>
		// Ends a session at once, keeping it a moment for the Undo that names this revoke.
		readonly revoke: (revoked: SessionRevoke) => Effect.Effect<void, AuthError>
		readonly watch: (secret: Option.Option<string>) => Stream.Stream<readonly ListedSession[], AuthError>
	}
>()('@deslop/gateway/sessions/server/Sessions') {
	static readonly migrations = sessionsMigrations

	static readonly layer = Layer.provide(
		Layer.effect(
			Sessions,
			Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const reactivity = yield* Reactivity.Reactivity
				const digest = yield* Digest.Digest
				const random = yield* SecureRandom.SecureRandom
				const owner = yield* ownerId
				function hash(secret: string) {
					return Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(secret)), bytes =>
						SessionId.make(Base64Url.encode(bytes))
					)
				}
				const table = sql(CookieSession.table)
				const revoked = sql(RevokedSession.table)
				const columns = sql.literal('id, userId, name, address, browser, createdAt, lastSeenAt, lastActivityAt')
				yield* sweepDeletions(RevokedSession.table, {
					id: SessionId,
					keys: ['sessions'],
					purge: (id, due) =>
						sql`DELETE FROM ${revoked} WHERE id = ${id} AND deleteAt <= ${DateTime.toEpochMillis(due)}`
				})
				const unavailable = AuthError.make({
					message: 'Session no longer available.',
					reason: AuthReason.cases.Failed.make({})
				})
				const changed = sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['sessions'])))
				const told = yield* PubSub.unbounded<AccessChange>()
				// Said once the change is committed, so an app that asks right after hears the new answer.
				function tell(id: SessionId) {
					return Effect.andThen(
						changed,
						sql.afterCommit(Effect.asVoid(PubSub.publish(told, AccessChange.make({sessions: [id]}))))
					)
				}
				const insert = SqlSchema.void({
					Request: CookieSession.insert,
					execute: row => sql`INSERT INTO ${table} ${sql.insert(row)}`
				})
				// Live sessions now: sampled after every committed session change and each minute, when expiry moves the cutoff; independent of the sweep.
				const activeSessions = Metric.gauge('auth.sessions.active', {description: 'Live sessions now'})
				const sampleActive = Effect.ignore(
					Effect.gen(function* () {
						const now = yield* DateTime.now
						const rows = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({total: Schema.Int})))(
							yield* sql`SELECT count(*) AS total FROM ${table} WHERE lastSeenAt > ${cutoff(now)}`
						)
						yield* Metric.update(activeSessions, rows[0]?.total ?? 0)
					}),
					{log: 'Warn', message: 'Live sessions could not be counted'}
				)
				yield* sql
					.reactive(['sessions'], sampleActive)
					.pipe(
						Stream.merge(Stream.mapEffect(Stream.tick(REFRESH), () => sampleActive)),
						Stream.runDrain,
						Effect.forkScoped
					)
				// Expired sessions already disappear at their cutoff; the sweep only reclaims their rows.
				yield* DateTime.now.pipe(
					Effect.flatMap(now => sql`DELETE FROM ${table} WHERE lastSeenAt <= ${cutoff(now)}`),
					Effect.withSpan('Sessions.sweep'),
					Effect.ignore({log: 'Warn', message: 'Expired sessions could not be deleted'}),
					Effect.repeat(Schedule.spaced(Duration.hours(1))),
					Effect.forkScoped
				)
				const list = Effect.gen(function* () {
					const since = cutoff(yield* DateTime.now)
					return yield* readable(
						yield* sql`SELECT * FROM ${table} WHERE userId = ${owner} AND lastSeenAt > ${since}
							ORDER BY coalesce(lastActivityAt, createdAt) DESC, createdAt DESC`
					)
				}).pipe(Effect.withSpan('Sessions.list'), asAuthError('Cannot list sessions'))
				return Sessions.of({
					active: Effect.fn('Sessions.active')(function* (_machine, ids) {
						const since = cutoff(yield* DateTime.now)

						return Array.map(
							yield* SqlSchema.findAll({
								Request: Schema.Void,
								Result: Schema.Struct({id: SessionId}),
								execute: () =>
									sql`SELECT id FROM ${table} WHERE id IN ${sql.in(ids)} AND userId = ${owner} AND lastSeenAt > ${since}`
							})(),
							row => row.id
						)
					}, asAuthError('Cannot read active sessions')),
					changes: () =>
						PubSub.subscribe(told).pipe(
							Effect.map(heard =>
								Stream.tick(SIGN_OF_LIFE).pipe(
									Stream.drop(1),
									Stream.map(() => Option.none<AccessChange>()),
									Stream.merge(Stream.map(Stream.fromSubscription(heard), Option.some)),
									Stream.prepend([Option.none<AccessChange>()])
								)
							),
							Stream.unwrap
						),
					create: Effect.fn('Sessions.create')(function* (signed) {
						const secret = Base64Url.encode(yield* random.randomBytes(32))
						const now = yield* DateTime.now
						yield* insert({
							...signed,
							createdAt: now,
							id: yield* hash(secret),
							lastActivityAt: Option.some(now),
							lastSeenAt: now,
							userId: owner
						})
						yield* changed
						return secret
					}, asAuthError('Cannot create the session')),
					current: Effect.fn('Sessions.current')(function* (secret, purpose) {
						const id = yield* hash(secret)
						const at = yield* DateTime.now
						const now = DateTime.toEpochMillis(at)
						const active = purpose === 'use' ? sql`, lastActivityAt = max(coalesce(lastActivityAt, 0), ${now})` : sql``
						const found = yield* SqlSchema.findOneOption({
							Request: Schema.Void,
							Result: CookieSession,
							execute: () => sql`UPDATE ${table} SET lastSeenAt = max(lastSeenAt, ${now})${active}
								WHERE id = ${id} AND lastSeenAt > ${cutoff(at)} RETURNING *`
						})()
						if (Option.isSome(found)) {
							yield* sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['sessionActivity'])))
						}
						return found
					}, asAuthError('Cannot read the session')),
					forget: Effect.fn('Sessions.forget')(
						function* (secret) {
							const id = yield* hash(secret)

							// Signing out itself also takes back an Undo another browser may still have, in one transaction, so no revoke or Undo lands between the two.
							yield* sql`DELETE FROM ${revoked} WHERE id = ${id}`
							if (Array.isReadonlyArrayEmpty(yield* sql`DELETE FROM ${table} WHERE id = ${id} RETURNING id`)) return
							yield* tell(id)
						},
						sql.withTransaction,
						asAuthError('Cannot sign out; no changes committed')
					),
					open: secret =>
						Stream.unwrap(
							Effect.map(hash(secret), id =>
								sql.reactive(
									['sessions'],
									Effect.gen(function* () {
										const since = cutoff(yield* DateTime.now)
										return Array.isReadonlyArrayNonEmpty(
											yield* sql`SELECT id FROM ${table} WHERE id = ${id} AND lastSeenAt > ${since}`
										)
									}).pipe(asAuthError('Cannot read the session'))
								)
							).pipe(asAuthError('Cannot read the session'))
						),
					remove: Effect.fn('Sessions.remove')(
						function* (id) {
							const removed = yield* sql`DELETE FROM ${table} WHERE id = ${id} AND userId = ${owner} RETURNING id`
							// One already revoked can no longer come back either.
							const waiting = yield* sql`DELETE FROM ${revoked} WHERE id = ${id} AND userId = ${owner} RETURNING id`
							if (Array.isReadonlyArrayEmpty(removed) && Array.isReadonlyArrayEmpty(waiting)) return yield* unavailable
							yield* tell(SessionId.make(id))
						},
						sql.withTransaction,
						asAuthError('Cannot sign out the session; no changes committed')
					),
					restore: Effect.fn('Sessions.restore')(
						function* (undone) {
							const now = yield* DateTime.now
							const back = yield* sql`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${revoked}
								WHERE id = ${undone.id} AND userId = ${owner} AND revokeId = ${undone.revoke}
								AND deleteAt > ${DateTime.toEpochMillis(now)} AND lastSeenAt > ${cutoff(now)} RETURNING id`
							if (Array.isReadonlyArrayEmpty(back)) {
								// Asked again for one already back, such as after an answer that was lost, there is nothing left to do.
								const live = yield* sql`SELECT id FROM ${table}
									WHERE id = ${undone.id} AND userId = ${owner} AND lastSeenAt > ${cutoff(now)}`
								if (Array.isReadonlyArrayEmpty(live)) return yield* unavailable
								return
							}
							yield* sql`DELETE FROM ${revoked} WHERE id = ${undone.id}`
							yield* tell(undone.id)
						},
						sql.withTransaction,
						asAuthError('Cannot bring back the session; no changes committed')
					),
					revoke: Effect.fn('Sessions.revoke')(
						function* (asked) {
							const until = DateTime.toEpochMillis(yield* undoUntil)
							const ended = yield* sql`INSERT INTO ${revoked} (${columns}, revokedBy, revokeId, deleteAt)
								SELECT ${columns}, ${owner}, ${asked.revoke}, ${until} FROM ${table} WHERE id = ${asked.id} AND userId = ${owner} RETURNING id`
							if (Array.isReadonlyArrayEmpty(ended)) {
								// Another revoke already ended it: asked for twice, neither Undo may bring it back alone.
								const twice =
									yield* sql`DELETE FROM ${revoked} WHERE id = ${asked.id} AND userId = ${owner} AND revokeId <> ${asked.revoke} RETURNING id`
								if (Array.isReadonlyArrayEmpty(twice)) return yield* unavailable
								return
							}
							yield* sql`DELETE FROM ${table} WHERE id = ${asked.id}`
							yield* tell(asked.id)
						},
						sql.withTransaction,
						asAuthError('Cannot sign out the session; no changes committed')
					),
					watch: secret =>
						Stream.unwrap(
							Effect.gen(function* () {
								const own = yield* Option.match(secret, {
									onNone: () => Effect.succeed(Option.none<SessionId>()),
									onSome: value => Effect.asSome(hash(value))
								})
								return Stream.merge(
									sql.reactive(['sessionActivity', 'sessions'], list),
									Stream.tick(REFRESH).pipe(
										Stream.drop(1),
										Stream.mapEffect(() => list)
									)
								).pipe(
									Stream.map(
										Array.map(row =>
											ListedSession.make({
												...Struct.pick(row, ['address', 'browser', 'createdAt', 'id', 'lastActivityAt']),
												current: Option.contains(own, row.id)
											})
										)
									),
									Stream.changesWith(Schema.toEquivalence(Schema.Array(ListedSession))),
									Stream.buffer({capacity: 1, strategy: 'sliding'})
								)
							}).pipe(asAuthError('Cannot list sessions'))
						)
				})
			})
		),
		Sessions.migrations
	)
}
