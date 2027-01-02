import {Array, Clock, Context, DateTime, Effect, Equal, Layer, MutableRef, Option, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {AuthError, UserId, UserIds, asAuthError, noAccess} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'

import type {Admin} from './admin.ts'
import {GIVEN_APPS, Grant, Person, Role} from './contract.ts'
import type {Decision} from './contract.ts'
import {peopleMigrations} from './migrations.ts'

import {Impersonations} from '#impersonations/server.ts'
import {Sessions} from '#sessions/server.ts'

// How many wait at once, how long, and how many new ones one network may send in an hour, however much of it is counted.
const WAITING = {days: 30, most: 20, perNetwork: 5} as const

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly people: never
	}
}

// Who besides the admin may use the apps. A person is their GitHub number, asks by signing in, and stays as the admin decided until the admin decides otherwise.
export class People extends Context.Service<People>()('@deslop/gateway/people/server/People', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const impersonations = yield* Impersonations
		const sessions = yield* Sessions
		const table = sql(Person.table)
		const roles = sql(Grant.table)
		const changed = sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['people'])))
		// The networks of each new person since the last sweep, in memory alone.
		const sent = MutableRef.make<readonly string[]>([])
		const find = SqlSchema.findOneOption({
			Request: UserId,
			Result: Person,
			execute: id => sql`SELECT * FROM ${table} WHERE id = ${id}`
		})
		const insert = SqlSchema.void({
			Request: Person.insert,
			execute: row => sql`INSERT INTO ${table} ${sql.insert(row)}`
		})
		const approved = SqlSchema.findAll({
			Request: UserIds,
			Result: Schema.Struct({id: UserId}),
			execute: ids => sql`SELECT id FROM ${table} WHERE id IN ${sql.in(ids)} AND standing = 'user'`
		})
		const allowed = SqlSchema.findAll({
			Request: Schema.Struct({app: Schema.String, people: UserIds}),
			Result: Schema.Struct({id: UserId}),
			execute: asked => sql`SELECT id FROM ${table} JOIN ${roles} ON person = id
				WHERE id IN ${sql.in(asked.people)} AND app = ${asked.app} AND standing = 'user'`
		})
		const findRole = SqlSchema.findOneOption({
			Request: Schema.Struct({app: Schema.String, person: UserId}),
			Result: Schema.Struct({role: Role}),
			execute: asked => sql`SELECT role FROM ${roles} WHERE person = ${asked.person} AND app = ${asked.app}`
		})
		const countWaiting = SqlSchema.findOne({
			Request: Schema.Void,
			Result: Schema.Struct({waiting: Schema.Int}),
			execute: () => sql`SELECT count(*) AS waiting FROM ${table} WHERE standing = 'waiting'`
		})
		yield* everySoOften(
			'People.sweep',
			{every: '1 hour', failed: 'People who waited too long could not be deleted'},
			Effect.gen(function* () {
				MutableRef.set(sent, [])
				const since = pipe(yield* DateTime.now, DateTime.subtract({days: WAITING.days}), DateTime.toEpochMillis)
				if (
					Array.isReadonlyArrayEmpty(
						yield* sql`DELETE FROM ${table} WHERE standing = 'waiting' AND askedAt < ${since} RETURNING id`
					)
				) {
					return false
				}
				yield* changed
				return true
			})
		)
		return {
			// Which of these people may use an app.
			allowed: Effect.fn('People.allowed')(function* (app: string, ids: readonly UserId[]) {
				return Array.map(yield* allowed({app, people: ids}), Struct.get('id'))
			}, asAuthError('Cannot read who may use the app')),
			// Which of these people are approved.
			approved: Effect.fn('People.approved')(function* (ids: readonly UserId[]) {
				return Array.map(yield* approved(ids), Struct.get('id'))
			}, asAuthError('Cannot read who is approved')),
			// Someone signed in: they wait, unless the admin decided already. Fails for whom the admin refused, and when too many ask.
			ask: Effect.fn('People.ask')(
				function* (who: {readonly id: UserId; readonly name: string; readonly networks: readonly string[]}) {
					const known = Option.getOrUndefined(yield* find(who.id))
					if (known?.standing === 'refused') return yield* noAccess
					if (known?.name === who.name) return
					if (Option.isSome(Option.fromUndefinedOr(known))) {
						yield* sql`UPDATE ${table} SET name = ${who.name} WHERE id = ${who.id}`
						return yield* changed
					}
					if (
						Array.some(
							who.networks,
							network => Array.countBy(MutableRef.get(sent), Equal.equals(network)) >= WAITING.perNetwork
						) ||
						(yield* countWaiting()).waiting >= WAITING.most
					) {
						return yield* AuthError.make({message: 'Too many people are waiting. Try again later.', reason: 'Refused'})
					}
					MutableRef.update(sent, Array.appendAll(who.networks))
					yield* insert({
						askedAt: yield* DateTime.now,
						decidedAt: Option.none(),
						id: who.id,
						name: who.name,
						standing: 'waiting'
					})
					yield* changed
				},
				sql.withTransaction,
				asAuthError('Cannot ask for access')
			),
			// Approves whoever waits or was refused, who is nothing in any app until given one, refuses whoever waits, or takes back an approval and all that came with it. All they have open ends as it is committed, and is let in anew where they still may.
			decide: Effect.fn('People.decide')(
				function* (_admin: Admin, id: string, decision: Decision) {
					const now = yield* Clock.currentTimeMillis
					const found = yield* {
						approve: sql`UPDATE ${table} SET standing = 'user', decidedAt = ${now} WHERE id = ${id} AND standing <> 'user' RETURNING id`,
						refuse: sql`UPDATE ${table} SET standing = 'refused', decidedAt = ${now} WHERE id = ${id} AND standing = 'waiting' RETURNING id`,
						remove: sql`DELETE FROM ${table} WHERE id = ${id} AND standing = 'user' RETURNING id`
					}[decision]
					if (Array.isReadonlyArrayEmpty(found)) {
						return yield* answered(AuthError.make({message: 'This was already decided.', reason: 'Invalid'}))
					}
					if (decision === 'remove') {
						yield* sql`DELETE FROM ${roles} WHERE person = ${id}`
						yield* impersonations.endAs(UserId.make(id))
					}
					yield* decision === 'approve' ? sessions.tell : sessions.drop(UserId.make(id))
					yield* changed
				},
				sql.withTransaction,
				asAuthError('Cannot decide; no changes committed')
			),
			// Lets someone approved be something in one app, or nothing. What they have open there is asked about again at once.
			give: Effect.fn('People.give')(
				function* (_admin: Admin, person: UserId, app: string, role: Option.Option<Role>) {
					if (!Array.contains<string>(GIVEN_APPS, app)) {
						return yield* answered(AuthError.make({message: 'This app is the owner’s alone.', reason: 'Refused'}))
					}
					if (Array.isReadonlyArrayEmpty(yield* approved([person]))) {
						return yield* answered(AuthError.make({message: 'They are not approved.', reason: 'Invalid'}))
					}
					yield* Option.match(role, {
						onNone: () => sql`DELETE FROM ${roles} WHERE person = ${person} AND app = ${app}`,
						onSome: given => sql`INSERT INTO ${roles} ${sql.insert({app, person, role: given})}
							ON CONFLICT (person, app) DO UPDATE SET role = excluded.role`
					})
					yield* sessions.tell
					yield* changed
				},
				sql.withTransaction,
				asAuthError('Cannot change what they may use; no changes committed')
			),
			// Everyone the admin decides or decided about, whoever asked first on top, so a newcomer moves nobody from under a finger.
			list: Effect.fn('People.list')(function* (_admin: Admin) {
				return yield* SqlSchema.findAll({
					Request: Schema.Void,
					Result: Person,
					execute: () => sql`SELECT * FROM ${table} ORDER BY askedAt, id`
				})()
			}, asAuthError('Cannot list people')),
			// What someone approved is in one app.
			roleIn: Effect.fn('People.roleIn')(function* (app: string, person: UserId) {
				return Option.map(yield* findRole({app, person}), Struct.get('role'))
			}, asAuthError('Cannot read what they may use')),
			// What everyone is in each app.
			roles: Effect.fn('People.roles')(function* (_admin: Admin) {
				return yield* SqlSchema.findAll({
					Request: Schema.Void,
					Result: Grant,
					execute: () => sql`SELECT * FROM ${roles}`
				})()
			}, asAuthError('Cannot list what people may use'))
		}
	})
}) {
	static readonly migrations = peopleMigrations

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
