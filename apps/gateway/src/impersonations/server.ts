import {
	Array,
	Clock,
	Context,
	DateTime,
	Duration,
	Effect,
	Layer,
	Number,
	Option,
	Redacted,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {AuthError, asAuthError} from '@deslop/runtime/shared/auth'
import type {IdentifyRequest, UserId} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'

import {DeviceMark, Impersonation, SeenAs, browserMark} from './contract.ts'
import {impersonationsMigrations} from './migrations.ts'

import {Guests} from '#guests/server.ts'
import type {Admin} from '#people/admin.ts'
import {peopleMigrations} from '#people/migrations.ts'
import {Sessions} from '#sessions/server.ts'
import {Tailnet, ownDevice} from '#tailnet/server.ts'

const LASTS = Duration.hours(1)

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly impersonations: never
	}
}

// Who the owner's devices are in every app but Gateway. Only the owner starts one, for the device they ask from and an hour at most, and apps are told that person and nothing else.
export class Impersonations extends Context.Service<Impersonations>()(
	'@deslop/gateway/impersonations/server/Impersonations',
	{
		make: Effect.gen(function* () {
			const sql = yield* SqlClient.SqlClient
			const reactivity = yield* Reactivity.Reactivity
			const guests = yield* Guests
			const sessions = yield* Sessions
			const tailnet = yield* Tailnet
			const table = sql(Impersonation.table)
			const marked = sql(DeviceMark.table)
			// Every app asks again who each of its callers is.
			const tell = Effect.andThen(
				sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['impersonations']))),
				sessions.tell
			)
			const findMarks = SqlSchema.findAll({
				Request: Schema.Array(Schema.String),
				Result: DeviceMark,
				execute: marks => sql`SELECT * FROM ${marked} WHERE mark IN ${sql.in(marks)}`
			})
			const findSeen = SqlSchema.findOneOption({
				Request: Schema.Struct({marks: Schema.Array(Schema.String), now: Schema.Int}),
				Result: SeenAs,
				// Nobody is seen as someone who is not approved any more.
				execute: asked => sql`
					SELECT seen.expiresAt, seen.person, coalesce(people.name, '') AS name
					FROM ${table} AS seen LEFT JOIN people ON people.id = seen.person AND people.standing = 'user'
					WHERE seen.device IN (SELECT device FROM ${marked} WHERE mark IN ${sql.in(asked.marks)})
						AND seen.endedAt IS NULL AND seen.expiresAt > ${asked.now}
						AND (seen.person IS NULL OR people.id IS NOT NULL)
				`
			})
			const insert = SqlSchema.void({
				Request: Impersonation.insert,
				execute: row => sql`INSERT INTO ${table} ${sql.insert(row)}`
			})

			// What tells the owner's device apart in a request already known to be theirs. Without a session or a browser's cookie only an iPhone counts: whatever else calls from a device of theirs is an agent or a command, which is always the owner.
			const marksOf = Effect.fnUntraced(function* (request: IdentifyRequest) {
				const session = yield* Option.match(request.session, {
					onNone: () => Effect.succeedNone,
					onSome: secret => sessions.markOf(Redacted.value(secret))
				})
				const signedIn = Option.flatMap(session, Struct.get('mark'))
				const browser = yield* Option.match(request.guest, {
					onNone: () => Effect.succeedNone,
					onSome: cookie => guests.nameOf(Redacted.value(cookie))
				})
				const asked = request.address.pipe(
					Option.map(address => ownDevice(tailnet, address)),
					Effect.transposeOption,
					Effect.map(Option.flatten)
				)
				// A device that Tailscale cannot name now still has its session's mark or its cookie. With neither, who it is stays unsaid.
				const device = yield* Option.isSome(signedIn) || Option.isSome(browser)
					? Effect.map(Effect.option(asked), Option.flatten)
					: asked
				const system = pipe(
					device,
					Option.flatMap(found => found.Node.Hostinfo),
					Option.flatMap(Struct.get('OS'))
				)
				if (Option.isNone(session) && Option.isNone(browser) && !Option.contains(system, 'iOS')) return []
				const marks = Array.dedupe(
					Array.getSomes([
						signedIn,
						Option.map(browser, browserMark),
						pipe(
							device,
							Option.flatMap(found => found.Node.StableID),
							Option.map(id => `device:${id}`)
						)
					])
				)
				// A session from before devices were told apart takes the mark it is first seen with.
				if (Option.isSome(session) && Option.isNone(signedIn) && Array.isReadonlyArrayNonEmpty(marks)) {
					yield* Effect.transposeOption(
						Option.map(request.session, secret => sessions.mark(Redacted.value(secret), Array.headNonEmpty(marks)))
					)
				}
				return marks
			})

			// Marks seen together are of one device. Where each was known apart, the two become one, and the newest thing said of either holds.
			const join = Effect.fnUntraced(function* (marks: Array.NonEmptyReadonlyArray<string>) {
				const known = yield* findMarks(marks)
				const devices = Array.dedupe(Array.map(known, Struct.get('device')))
				const device = Option.getOrElse(Array.head(devices), () => Array.headNonEmpty(marks))
				if (known.length === marks.length && devices.length === 1) return device
				const now = yield* Clock.currentTimeMillis
				const open = sql`device IN ${sql.in(Array.append(devices, device))} AND endedAt IS NULL`
				yield* sql`UPDATE ${table} SET endedAt = ${now}
					WHERE ${open} AND id <> (SELECT max(id) FROM ${table} WHERE ${open})`
				yield* sql`UPDATE ${table} SET device = ${device} WHERE device IN ${sql.in(devices)}`
				yield* sql`UPDATE ${marked} SET device = ${device} WHERE device IN ${sql.in(devices)}`
				yield* sql`INSERT INTO ${marked} ${sql.insert(Array.map(marks, mark => ({device, mark})))}
					ON CONFLICT (mark) DO NOTHING`
				if (Array.isReadonlyArrayNonEmpty(yield* sql`SELECT id FROM ${table} WHERE ${open}`)) yield* tell
				return device
			}, sql.withTransaction)

			// Ended as its hour passes, also while nobody asks, so that what is open changes with it.
			const due = reactivity
				.stream(
					['impersonations'],
					SqlSchema.findOne({
						Request: Schema.Void,
						Result: Schema.Struct({next: Schema.OptionFromNullOr(Schema.Int)}),
						execute: () => sql`SELECT min(expiresAt) AS next FROM ${table} WHERE endedAt IS NULL`
					})()
				)
				.pipe(
					Stream.switchMap(found =>
						Option.match(found.next, {
							onNone: () => Stream.empty,
							onSome: at =>
								Stream.fromEffect(
									// A timer may fire a moment early, and then nothing would be over yet.
									Effect.flatMap(Clock.currentTimeMillis, now =>
										Effect.sleep(Duration.millis(Number.increment(Number.max(0, at - now))))
									)
								)
						})
					),
					// The round below still comes every minute.
					Stream.ignore({log: 'Warn'})
				)
			yield* everySoOften(
				'Impersonations.expire',
				{every: '1 minute', failed: 'An impersonation whose hour passed could not be ended', when: due},
				Effect.gen(function* () {
					const over = yield* sql`UPDATE ${table} SET endedAt = expiresAt
						WHERE endedAt IS NULL AND expiresAt <= ${yield* Clock.currentTimeMillis} RETURNING id`
					if (Array.isReadonlyArrayNonEmpty(over)) yield* tell
					return Array.isReadonlyArrayNonEmpty(over)
				}).pipe(sql.withTransaction)
			)

			return {
				// Makes the device that asks the owner again.
				end: Effect.fn('Impersonations.end')(
					function* (_admin: Admin, request: IdentifyRequest) {
						const marks = yield* marksOf(request)
						if (Array.isReadonlyArrayEmpty(marks)) return
						const now = yield* Clock.currentTimeMillis
						yield* sql`UPDATE ${table} SET endedAt = ${now} WHERE endedAt IS NULL
							AND device IN (SELECT device FROM ${marked} WHERE mark IN ${sql.in(marks)})`
						yield* tell
					},
					sql.withTransaction,
					asAuthError('Cannot end it; this device is still somebody else')
				),
				// Ends every one of someone who was removed, part of what removes them.
				endAs: Effect.fn('Impersonations.endAs')(function* (person: UserId) {
					const now = yield* Clock.currentTimeMillis
					yield* sql`UPDATE ${table} SET endedAt = ${now} WHERE person = ${person} AND endedAt IS NULL`
					yield* tell
				}),
				// The last time of each person, and of a guest.
				latest: Effect.fn('Impersonations.latest')(function* (_admin: Admin) {
					return yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Impersonation,
						execute: () => sql`SELECT * FROM ${table} WHERE id IN (SELECT max(id) FROM ${table} GROUP BY person)`
					})()
				}, asAuthError('Cannot list them')),
				// Who the device that asks is in every app, where that is not its owner. Only asked of a request known to be the owner's.
				seenAs: Effect.fn('Impersonations.seenAs')(function* (request: IdentifyRequest) {
					const marks = yield* marksOf(request)
					if (!Array.isReadonlyArrayNonEmpty(marks)) return Option.none()
					if (marks.length > 1) yield* join(marks)
					return yield* findSeen({marks, now: yield* Clock.currentTimeMillis})
				}, asAuthError('Cannot tell who this device is')),
				// Makes the device that asks someone approved in every app, or a guest, in place of whoever it was.
				start: Effect.fn('Impersonations.start')(
					function* (_admin: Admin, person: Option.Option<UserId>, request: IdentifyRequest) {
						const marks = yield* marksOf(request)
						if (!Array.isReadonlyArrayNonEmpty(marks)) {
							return yield* answered(
								AuthError.make({message: 'Sign in again on this device first.', reason: 'Invalid'})
							)
						}
						const device = yield* join(marks)
						const now = yield* DateTime.now
						yield* sql`UPDATE ${table} SET endedAt = ${DateTime.toEpochMillis(now)}
							WHERE device = ${device} AND endedAt IS NULL`
						yield* insert({
							device,
							endedAt: Option.none(),
							expiresAt: DateTime.addDuration(now, LASTS),
							person,
							startedAt: now
						})
						// Undone by this, as is whatever ended for it.
						if (Option.isNone(yield* findSeen({marks, now: DateTime.toEpochMillis(now)}))) {
							return yield* answered(AuthError.make({message: 'They are not approved any more.', reason: 'Invalid'}))
						}
						yield* tell
					},
					sql.withTransaction,
					asAuthError('Cannot start it; this device is who it was')
				)
			}
		})
	}
) {
	static readonly migrations = impersonationsMigrations

	static readonly layer = Layer.provide(
		Layer.effect(this, this.make),
		Layer.merge(Impersonations.migrations, peopleMigrations)
	)
}
