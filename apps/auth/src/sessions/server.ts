import {
	Array,
	Clock,
	Context,
	DateTime,
	Duration,
	Effect,
	Layer,
	Metric,
	Number,
	Option,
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

import {AuthError, AuthReason, SessionId, UserId, asAuthError} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'
import {TIME_FRAME_DURATIONS, type TimeFrame} from '@deslop/runtime/shared/time'

import {CookieSession, ListedSession, RequestCount, SessionWindow, type EndIdleParams} from './contract.ts'
import {sessionsMigrations} from './migrations.ts'

import type {Machine} from '#tailnet/server.ts'

const IDLE_DAYS = 30
// Request counts older than the longest range are dropped.
const KEPT_DAYS = 30
// Slide the window even when there are no new requests.
const REFRESH = Duration.minutes(1)

function minuteOf(at: DateTime.Utc) {
	return Math.floor(DateTime.toEpochMillis(at) / Duration.toMillis(Duration.minutes(1)))
}

// Read and revoke against the same rolling window, including the partial minute at its start.
function firstMinute(now: DateTime.Utc, range: TimeFrame) {
	return minuteOf(now) - Duration.toMinutes(TIME_FRAME_DURATIONS[range])
}

class CountedSession extends Schema.Class<CountedSession, {readonly brand: unique symbol}>('auth/CountedSession')({
	...CookieSession.fields,
	denied: Schema.Int,
	requests: Schema.Int
}) {}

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

export class Sessions extends Context.Service<
	Sessions,
	{
		// Which sessions are still live, answered only to an app on this machine.
		readonly active: (machine: Machine, ids: readonly SessionId[]) => Effect.Effect<readonly SessionId[], AuthError>
		// Counts one request a session sent: allowed, or denied when its person may not enter.
		readonly count: (id: string, allowed: boolean) => Effect.Effect<void, AuthError>
		readonly create: (user: UserId, address: Option.Option<string>, browser: string) => Effect.Effect<string, AuthError>
		readonly current: (
			secret: string,
			purpose: IdentifyPurpose
		) => Effect.Effect<Option.Option<CookieSession>, AuthError>
		readonly endIdle: (
			input: EndIdleParams,
			user: UserId,
			secret: Option.Option<string>
		) => Effect.Effect<void, AuthError>
		readonly forget: (secret: string) => Effect.Effect<void, AuthError>
		readonly forgetPerson: (user: UserId) => Effect.Effect<void, AuthError>
		readonly list: (user: UserId) => Effect.Effect<CookieSession[], AuthError>
		readonly remove: (id: string, user: UserId) => Effect.Effect<void, AuthError>
		readonly watch: (
			user: UserId,
			secret: Option.Option<string>,
			range: TimeFrame
		) => Stream.Stream<readonly ListedSession[], AuthError>
	}
>()('@deslop/auth/sessions/server/Sessions') {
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
				function changed(user: UserId, options: {readonly identity: boolean}) {
					const keys = options.identity ? ['sessions', sessionRows(user)] : [sessionRows(user)]
					return sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(keys)))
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
							sql`DELETE FROM ${counts} WHERE minute < ${minuteOf(DateTime.subtract(now, {days: KEPT_DAYS}))} OR sessionId NOT IN (SELECT id FROM ${table})`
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
					return yield* SqlSchema.findOneOption({
						Request: Schema.Void,
						Result: CookieSession,
						execute: () =>
							purpose === 'use'
								? sql`SELECT * FROM ${table} WHERE id = ${id} AND lastSeenAt > ${since}`
								: sql`UPDATE ${table} SET lastSeenAt = max(lastSeenAt, ${now})
								   WHERE id = ${id} AND lastSeenAt > ${since} RETURNING *`
					})()
				}, asAuthError('Cannot read the session'))
				const list = Effect.fn('Sessions.list')(function* (user: UserId) {
					const since = cutoff(yield* DateTime.now)
					return yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: CookieSession,
						execute: () =>
							sql`SELECT * FROM ${table} WHERE userId = ${user} AND lastSeenAt > ${since}
								ORDER BY lastActivityAt DESC, createdAt DESC`
					})()
				}, asAuthError('Cannot list sessions'))
				// A single snapshot keeps a new session from looking idle while counts are still loading.
				const counted = Effect.fnUntraced(function* (window: SessionWindow) {
					const now = yield* DateTime.now
					return yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: CountedSession,
						execute: () =>
							sql`SELECT s.*, coalesce(sum(r.allowed + r.denied), 0) AS requests, coalesce(sum(r.denied), 0) AS denied
								FROM ${table} s LEFT JOIN ${counts} r ON s.id = r.sessionId AND r.minute >= ${firstMinute(now, window.range)}
								WHERE s.userId = ${window.viewer} AND s.lastSeenAt > ${cutoff(now)}
								GROUP BY s.id ORDER BY s.lastActivityAt DESC, s.createdAt DESC, s.id`
					})()
				}, asAuthError('Cannot list sessions'))
				const liveRows = yield* RcMap.make({
					lookup: (window: SessionWindow) =>
						sql.reactive([sessionRows(window.viewer)], counted(window)).pipe(
							Stream.switchMap(rows =>
								Stream.concat(
									Stream.succeed(rows),
									Stream.unfold(
										rows,
										Effect.fnUntraced(function* (live) {
											if (!Array.isReadonlyArrayNonEmpty(live)) return undefined

											yield* Effect.sleep(
												Number.clamp(
													pipe(
														live,
														Array.map(Struct.get('lastSeenAt')),
														Array.min(DateTime.Order),
														DateTime.add({days: IDLE_DAYS}),
														DateTime.toEpochMillis
													) - (yield* Clock.currentTimeMillis),
													{maximum: Duration.toMillis(REFRESH), minimum: 0}
												)
											)
											const next = yield* counted(window)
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
					// Only sessions named in the confirmation are candidates. A request that arrived since then wins.
					endIdle: Effect.fn('Sessions.endIdle')(function* (input, user, secret) {
						const excludeCaller = yield* Option.match(secret, {
							onNone: () => Effect.succeed(sql``),
							onSome: value => Effect.map(hash(value), id => sql`AND id <> ${id}`)
						})
						const now = yield* DateTime.now
						yield* sql`DELETE FROM ${table} WHERE userId = ${user} AND id IN ${sql.in(input.ids)}
							${excludeCaller} AND lastSeenAt > ${cutoff(now)}
							AND NOT EXISTS (SELECT 1 FROM ${counts} WHERE sessionId = ${table}.id AND minute >= ${firstMinute(now, input.range)})`
						yield* changed(user, {identity: true})
					}, asAuthError('Cannot end idle sessions')),
					forget: Effect.fn('Sessions.forget')(function* (secret) {
						const id = yield* hash(secret)

						const row = yield* SqlSchema.findOneOption({
							Request: Schema.Void,
							Result: Schema.Struct({userId: UserId}),
							execute: () => sql`DELETE FROM ${table} WHERE id = ${id} RETURNING userId`
						})()
						if (Option.isSome(row)) yield* changed(row.value.userId, {identity: true})
					}, asAuthError('Cannot sign out; no changes committed')),
					forgetPerson: Effect.fn('Sessions.forgetPerson')(function* (user) {
						yield* sql`DELETE FROM ${table} WHERE userId = ${user}`
						yield* changed(user, {identity: true})
					}, asAuthError('Cannot sign out the person; no changes committed')),
					list,
					remove: Effect.fn('Sessions.remove')(function* (id: string, user: UserId) {
						yield* sql`DELETE FROM ${table} WHERE id = ${id} AND userId = ${user}`
						yield* changed(user, {identity: true})
					}, asAuthError('Cannot sign out the session; no changes committed')),
					watch: (user, secret, range) =>
						Stream.unwrap(
							Effect.gen(function* () {
								const own = yield* Option.match(secret, {
									onNone: () => Effect.succeedNone,
									onSome: value => Effect.asSome(hash(value))
								})
								return (yield* RcMap.get(liveRows, SessionWindow.make({range, viewer: user}))).pipe(
									Stream.map(
										Array.map(row =>
											ListedSession.make({
												address: row.address,
												browser: row.browser,
												current: Option.contains(own, row.id),
												denied: row.denied,
												id: row.id,
												lastActivityAt: row.lastActivityAt,
												requests: row.requests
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
