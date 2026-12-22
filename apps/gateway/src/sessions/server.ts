import {
	Array,
	Clock,
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Function,
	Layer,
	Metric,
	Number,
	Option,
	PubSub,
	RcMap,
	Schedule,
	Schema,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {sweepDeletions, undoUntil} from '@deslop/runtime/server/deletions'
import {
	AccessChange,
	AuthError,
	AuthReason,
	PersonPrint,
	SessionId,
	UserId,
	asAuthError
} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'
import {ListedSession, RevokeId, SlotRequests, IDLE_DAYS, SLOTS, SLOT_MINUTES} from '@deslop/runtime/shared/identity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {CookieSession, DirectorySession, LiveSession, RequestCount, RevokedSession} from './contract.ts'
import type {SessionAct} from './contract.ts'
import {sessionsMigrations} from './migrations.ts'

import type {Machine} from '#tailnet/server.ts'

// Request counts older than the longest range are dropped.
const KEPT_DAYS = 30
// Slide the window even when there are no new requests.
const REFRESH = Duration.minutes(1)
// An app that misses two takes its connection for dead.
const SIGN_OF_LIFE = Duration.seconds(20)

function minuteOf(at: DateTime.Utc) {
	return Math.floor(DateTime.toEpochMillis(at) / Duration.toMillis(Duration.minutes(1)))
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly sessions: never
		readonly [key: `sessionRows:${string}`]: never
	}
}

// The lease still ends at exactly thirty days after the last accepted check.
export function cutoff(now: DateTime.Utc) {
	return DateTime.toEpochMillis(DateTime.subtract(now, {days: IDLE_DAYS}))
}

function sessionRows(user: UserId) {
	return `sessionRows:${user}` as const
}

// Each row is read alone, so one that no longer reads is left out of a list, never the whole list with it. Its cookie still opens nothing: signing in reads that one row and refuses.
export const readable = Effect.fn('Sessions.readable')(function* <S extends Schema.ConstraintDecoder<unknown>>(
	schema: S,
	rows: readonly unknown[]
) {
	const read = Array.getSomes(Array.map(rows, row => Schema.decodeUnknownOption(schema)(row)))
	if (read.length < rows.length) {
		yield* Effect.logWarning(`${rows.length - read.length} stored rows could not be read`)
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

export class Sessions extends Context.Service<
	Sessions,
	{
		// Which sessions are still live, answered only to an app on this machine.
		readonly active: (machine: Machine, ids: readonly SessionId[]) => Effect.Effect<readonly SessionId[], AuthError>
		// Whose access each committed change touched, told only to an app on this machine: nothing first, once it listens, then nothing every 20 seconds as a sign of life.
		readonly changes: (machine: Machine) => Stream.Stream<Option.Option<AccessChange>>
		// Counts one request a session sent: allowed, or denied when its person may not enter.
		readonly count: (id: string, allowed: boolean) => Effect.Effect<void, AuthError>
		readonly create: (user: UserId, address: Option.Option<string>, browser: string) => Effect.Effect<string, AuthError>
		readonly current: (
			secret: string,
			purpose: IdentifyPurpose
		) => Effect.Effect<Option.Option<CookieSession>, AuthError>
		readonly forget: (secret: string) => Effect.Effect<void, AuthError>
		// Ends every session of a person; `removed` when they lose all access with it, wherever they come from.
		readonly forgetPerson: (user: UserId, options: {readonly removed: boolean}) => Effect.Effect<void, AuthError>
		readonly list: (user: UserId) => Effect.Effect<CookieSession[], AuthError>
		readonly live: Effect.Effect<LiveSession[], AuthError>
		// Whether this secret opens a session: now, and again after any session changes.
		readonly open: (secret: string) => Stream.Stream<boolean, AuthError>
		// Every live session, whoever it belongs to, for the people list.
		readonly others: (viewer: UserId) => Stream.Stream<readonly DirectorySession[], AuthError>
		// Ends a session for good, with no Undo.
		readonly remove: (id: string, user: UserId) => Effect.Effect<void, AuthError>
		readonly requests: (user: UserId, range: TimeFrame) => Stream.Stream<readonly SlotRequests[], AuthError>
		// Undoes the revoke it names, only by whoever did it, and only while nothing else has ended the session.
		readonly restore: (act: SessionAct, revoke: RevokeId) => Effect.Effect<void, AuthError>
		// Ends a session at once, keeping it a moment for the Undo that names this revoke; one sent without a name has none.
		readonly revoke: (act: SessionAct, revoke: Option.Option<RevokeId>) => Effect.Effect<void, AuthError>
		readonly watch: (user: UserId, secret: Option.Option<string>) => Stream.Stream<readonly ListedSession[], AuthError>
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
				function hash(secret: string) {
					return Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(secret)), Base64Url.encode)
				}
				const table = sql(CookieSession.table)
				const counts = sql(RequestCount.table)
				const revoked = sql(RevokedSession.table)
				const columns = sql.literal('id, userId, address, browser, createdAt, lastSeenAt, lastActivityAt')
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
				function changed(user: UserId, options: {readonly identity: boolean}) {
					const keys = options.identity ? ['sessions', sessionRows(user)] : [sessionRows(user)]
					return sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(keys)))
				}
				const told = yield* PubSub.unbounded<AccessChange>()
				// Said once the change is committed, so an app that asks right after hears the new answer.
				function tell(change: AccessChange) {
					return sql.afterCommit(Effect.asVoid(PubSub.publish(told, change)))
				}
				function tellSession(id: SessionId) {
					return tell(AccessChange.make({person: Option.none(), sessions: [id]}))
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
				// Expired sessions already disappear at their cutoff; the sweep only reclaims their rows, and the counts of sessions gone or older than any range.
				yield* DateTime.now.pipe(
					Effect.flatMap(now =>
						Effect.andThen(
							sql`DELETE FROM ${table} WHERE lastSeenAt <= ${cutoff(now)}`,
							sql`DELETE FROM ${counts} WHERE minute < ${minuteOf(DateTime.subtract(now, {days: KEPT_DAYS}))} OR sessionId NOT IN (SELECT id FROM ${table} UNION ALL SELECT id FROM ${revoked})`
						)
					),
					Effect.withSpan('Sessions.sweep'),
					Effect.ignore({log: 'Warn', message: 'Expired sessions could not be deleted'}),
					Effect.repeat(Schedule.spaced(Duration.hours(1))),
					Effect.forkScoped
				)
				const current = Effect.fn('Sessions.current')(function* (secret: string, purpose: IdentifyPurpose) {
					const id = yield* hash(secret)
					const at = yield* DateTime.now
					const now = DateTime.toEpochMillis(at)
					const since = cutoff(at)
					// Real requests renew their lease in the same commit as their outcome.
					const result = yield* SqlSchema.findOneOption({
						Request: Schema.Void,
						Result: CookieSession,
						execute: () =>
							purpose === 'use'
								? sql`SELECT * FROM ${table} WHERE id = ${id} AND lastSeenAt > ${since}`
								: sql`UPDATE ${table} SET lastSeenAt = max(lastSeenAt, ${now})
								   WHERE id = ${id} AND lastSeenAt > ${since} RETURNING *`
					})()
					if (purpose === 'verify' && Option.isSome(result)) {
						yield* changed(result.value.userId, {identity: false})
					}
					return result
				}, asAuthError('Cannot read the session'))
				const list = Effect.fn('Sessions.list')(function* (user: UserId) {
					const since = cutoff(yield* DateTime.now)
					return yield* readable(
						CookieSession,
						yield* sql`SELECT * FROM ${table} WHERE userId = ${user} AND lastSeenAt > ${since}
							ORDER BY coalesce(lastActivityAt, createdAt) DESC, createdAt DESC`
					)
				}, asAuthError('Cannot list sessions'))
				const everyLive = Effect.gen(function* () {
					const since = cutoff(yield* DateTime.now)
					return yield* readable(
						LiveSession,
						yield* sql`SELECT userId, lastActivityAt FROM ${table} WHERE lastSeenAt > ${since} ORDER BY lastActivityAt DESC`
					)
				}).pipe(Effect.withSpan('Sessions.live'), asAuthError('Cannot list sessions'))
				// The minutes of the range's newest slots, summed into its slots, which are whole multiples of the slot length.
				const counted = Effect.fnUntraced(function* (user: UserId, range: TimeFrame) {
					const now = yield* DateTime.now
					const slot = SLOT_MINUTES[range]
					const first =
						range === '30d'
							? minuteOf(DateTime.subtract(now, {days: KEPT_DAYS}))
							: (Math.floor(minuteOf(now) / slot) - Number.decrement(SLOTS[range])) * slot
					return yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: SlotRequests,
						execute: () =>
							sql`SELECT r.sessionId AS session, (r.minute / ${sql.literal(`${slot}`)}) * ${sql.literal(`${slot * 60_000}`)} AS at, SUM(r.allowed) AS allowed, SUM(r.denied) AS denied
								FROM ${counts} r JOIN ${table} s ON s.id = r.sessionId
								WHERE s.userId = ${user} AND s.lastSeenAt > ${cutoff(now)} AND r.minute >= ${first}
								GROUP BY r.sessionId, r.minute / ${sql.literal(`${slot}`)}
								ORDER BY at, r.sessionId`
					})()
				}, asAuthError('Cannot list requests'))
				const liveRows = yield* RcMap.make({
					lookup: (user: UserId) =>
						sql.reactive([sessionRows(user)], list(user)).pipe(
							Stream.switchMap(rows =>
								Stream.concat(
									Stream.succeed(rows),
									Stream.unfold(
										rows,
										Effect.fnUntraced(function* (live) {
											if (!Array.isReadonlyArrayNonEmpty(live)) return undefined

											yield* Effect.sleep(
												Number.max(
													0,
													pipe(
														live,
														Array.map(Struct.get('lastSeenAt')),
														Array.min(DateTime.Order),
														DateTime.add({days: IDLE_DAYS}),
														DateTime.toEpochMillis
													) - (yield* Clock.currentTimeMillis)
												)
											)
											const next = yield* list(user)
											return Tuple.make(next, next)
										})
									)
								)
							),
							Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
						)
				})
				return Sessions.of({
					active: Effect.fn('Sessions.active')(function* (_machine, ids) {
						const since = cutoff(yield* DateTime.now)

						return Array.map(
							yield* SqlSchema.findAll({
								Request: Schema.Void,
								Result: Schema.Struct({id: SessionId}),
								execute: () => sql`SELECT id FROM ${table} WHERE id IN ${sql.in(ids)} AND lastSeenAt > ${since}`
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
					count: Effect.fn('Sessions.count')(
						function* (id, allowed) {
							const at = yield* DateTime.now
							const now = DateTime.toEpochMillis(at)
							const touched = yield* SqlSchema.findOneOption({
								Request: Schema.Void,
								Result: Schema.Struct({userId: UserId}),
								execute: () => sql`UPDATE ${table} SET lastSeenAt = max(lastSeenAt, ${now}),
								lastActivityAt = max(coalesce(lastActivityAt, ${now}), ${now})
								WHERE id = ${id} AND lastSeenAt > ${cutoff(at)} RETURNING userId`
							})()
							if (Option.isNone(touched)) {
								return yield* AuthError.make({message: 'Sign in again.', reason: AuthReason.cases.SignIn.make({})})
							}
							const minute = minuteOf(at)
							const accepted = allowed ? 1 : 0
							yield* sql`INSERT INTO ${counts} (sessionId, minute, allowed, denied) VALUES (${id}, ${minute}, ${accepted}, ${1 - accepted})
							ON CONFLICT (sessionId, minute) DO UPDATE SET allowed = allowed + excluded.allowed, denied = denied + excluded.denied`
							yield* changed(touched.value.userId, {identity: false})
						},
						sql.withTransaction,
						asAuthError('Cannot count the request')
					),
					create: Effect.fn('Sessions.create')(function* (user, address, browser) {
						const secret = Base64Url.encode(yield* random.randomBytes(32))
						const now = yield* DateTime.now
						yield* insert({
							address,
							browser,
							createdAt: now,
							id: SessionId.make(yield* hash(secret)),
							lastActivityAt: Option.some(now),
							lastSeenAt: now,
							userId: user
						})
						yield* changed(user, {identity: true})
						return secret
					}, asAuthError('Cannot create the session')),
					current,
					forget: Effect.fn('Sessions.forget')(
						function* (secret) {
							const id = SessionId.make(yield* hash(secret))

							// Signing out itself also takes back an Undo someone else may still have, in one transaction, so no revoke or Undo lands between the two.
							yield* sql`DELETE FROM ${revoked} WHERE id = ${id}`
							const row = yield* SqlSchema.findOneOption({
								Request: Schema.Void,
								Result: Schema.Struct({userId: UserId}),
								execute: () => sql`DELETE FROM ${table} WHERE id = ${id} RETURNING userId`
							})()
							if (Option.isNone(row)) return
							yield* changed(row.value.userId, {identity: true})
							yield* tellSession(id)
						},
						sql.withTransaction,
						asAuthError('Cannot sign out; no changes committed')
					),
					forgetPerson: Effect.fn('Sessions.forgetPerson')(
						function* (user, options) {
							const ended = yield* SqlSchema.findAll({
								Request: Schema.Void,
								Result: Schema.Struct({id: SessionId}),
								execute: () => sql`DELETE FROM ${table} WHERE userId = ${user} RETURNING id`
							})()
							// No Undo outlives the person losing access.
							yield* sql`DELETE FROM ${revoked} WHERE userId = ${user}`
							yield* changed(user, {identity: true})
							if (!options.removed && Array.isReadonlyArrayEmpty(ended)) return
							yield* tell(
								AccessChange.make({
									person: options.removed ? Option.some(PersonPrint.make(yield* hash(user))) : Option.none(),
									sessions: Array.map(ended, Struct.get('id'))
								})
							)
						},
						sql.withTransaction,
						asAuthError('Cannot sign out the person; no changes committed')
					),
					list,
					live: everyLive,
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
					others: viewer => {
						const read = Effect.gen(function* () {
							const since = cutoff(yield* DateTime.now)
							return yield* readable(
								DirectorySession,
								yield* sql`SELECT id,userId,browser,createdAt,lastActivityAt FROM ${table} WHERE userId <> ${viewer} AND lastSeenAt > ${since} ORDER BY coalesce(lastActivityAt,createdAt) DESC,createdAt DESC`
							)
						}).pipe(asAuthError('Cannot list browser sessions'))
						return sql.reactive(['sessions'], read).pipe(
							Stream.merge(
								Stream.tick(REFRESH).pipe(
									Stream.drop(1),
									Stream.mapEffect(() => read)
								)
							),
							Stream.changesWith(Schema.toEquivalence(Schema.Array(DirectorySession)))
						)
					},
					remove: Effect.fn('Sessions.remove')(
						function* (id: string, user: UserId) {
							const removed = yield* sql`DELETE FROM ${table} WHERE id = ${id} AND userId = ${user} RETURNING userId`
							// One already revoked can no longer come back either.
							const waiting = yield* sql`DELETE FROM ${revoked} WHERE id = ${id} AND userId = ${user} RETURNING id`
							if (Array.isReadonlyArrayEmpty(removed) && Array.isReadonlyArrayEmpty(waiting)) return yield* unavailable
							yield* changed(user, {identity: true})
							if (Array.isReadonlyArrayNonEmpty(removed)) yield* tellSession(SessionId.make(id))
						},
						sql.withTransaction,
						asAuthError('Cannot sign out the session; no changes committed')
					),
					requests: (user, range) =>
						sql.reactive([sessionRows(user)], counted(user, range)).pipe(
							Stream.merge(
								Stream.tick(REFRESH).pipe(
									Stream.drop(1),
									Stream.mapEffect(() => counted(user, range))
								)
							),
							Stream.changesWith(Schema.toEquivalence(Schema.Array(SlotRequests))),
							Stream.buffer({capacity: 1, strategy: 'sliding'})
						),
					restore: Effect.fn('Sessions.restore')(
						function* (act, revoke) {
							const now = yield* DateTime.now
							const back = yield* sql`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${revoked}
								WHERE id = ${act.id} AND userId = ${act.person} AND revokedBy = ${act.by} AND revokeId = ${revoke}
								AND deleteAt > ${DateTime.toEpochMillis(now)} AND lastSeenAt > ${cutoff(now)} RETURNING id`
							if (Array.isReadonlyArrayEmpty(back)) {
								// Asked again for one already back, such as after an answer that was lost, there is nothing left to do.
								const live = yield* sql`SELECT id FROM ${table}
									WHERE id = ${act.id} AND userId = ${act.person} AND lastSeenAt > ${cutoff(now)}`
								if (Array.isReadonlyArrayEmpty(live)) return yield* unavailable
								return
							}
							yield* sql`DELETE FROM ${revoked} WHERE id = ${act.id}`
							yield* changed(act.person, {identity: true})
							yield* tellSession(act.id)
						},
						sql.withTransaction,
						asAuthError('Cannot bring back the session; no changes committed')
					),
					revoke: Effect.fn('Sessions.revoke')(
						function* (act, named) {
							const revoke = yield* Option.match(named, {
								onNone: () => Effect.map(random.uuidV4(), id => RevokeId.make(id)),
								onSome: Effect.succeed
							})
							const until = DateTime.toEpochMillis(yield* undoUntil)
							const ended = yield* sql`INSERT INTO ${revoked} (${columns}, revokedBy, revokeId, deleteAt)
								SELECT ${columns}, ${act.by}, ${revoke}, ${until} FROM ${table} WHERE id = ${act.id} AND userId = ${act.person} RETURNING id`
							if (Array.isReadonlyArrayEmpty(ended)) {
								// Another revoke already ended it: asked for twice, neither Undo may bring it back alone.
								const twice =
									yield* sql`DELETE FROM ${revoked} WHERE id = ${act.id} AND userId = ${act.person} AND revokeId <> ${revoke} RETURNING id`
								if (Array.isReadonlyArrayEmpty(twice)) return yield* unavailable
								return
							}
							yield* sql`DELETE FROM ${table} WHERE id = ${act.id}`
							yield* changed(act.person, {identity: true})
							yield* tellSession(act.id)
						},
						sql.withTransaction,
						asAuthError('Cannot sign out the session; no changes committed')
					),
					watch: (user, secret) =>
						Stream.unwrap(
							Effect.gen(function* () {
								const own = yield* Option.match(secret, {
									onNone: () => Effect.succeedNone,
									onSome: value => Effect.asSome(hash(value))
								})
								return (yield* RcMap.get(liveRows, user)).pipe(
									Stream.map(
										Array.map(row =>
											ListedSession.make({
												address: row.address,
												browser: row.browser,
												createdAt: row.createdAt,
												current: Option.contains(own, row.id),
												id: row.id,
												lastActivityAt: row.lastActivityAt,
												lastSeenAt: row.lastSeenAt
											})
										)
									),
									Stream.changesWith(Schema.toEquivalence(Schema.Array(ListedSession))),
									Stream.buffer({capacity: 1, strategy: 'sliding'})
								)
							})
						)
				})
			})
		),
		Sessions.migrations
	)
}
