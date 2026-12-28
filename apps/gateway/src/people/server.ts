import {Array, Clock, Context, DateTime, Effect, Equal, Layer, MutableRef, Option, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {AuthError, UserId, UserIds, asAuthError, noAccess} from '@deslop/runtime/shared/auth'
import type {Member} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'

import {Person} from './contract.ts'
import type {Decision} from './contract.ts'
import {peopleMigrations} from './migrations.ts'

import {Sessions} from '#sessions/server.ts'

// How many wait at once, how long, and how many new ones one network may send in an hour, however much of it is counted.
const WAITING = {days: 30, most: 20, perNetwork: 5} as const

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly people: never
	}
}

const Checked = Symbol('@deslop/gateway/people/server/Admin')

// Proof that the admin asks. Only `adminOf` makes one, so nobody else reads the people or decides about them.
type Admin = {readonly [Checked]: true}

export function adminOf(member: Member) {
	return Effect.filterOrFail(
		Effect.succeed<Admin>({[Checked]: true}),
		() => member.kind === 'admin',
		() => noAccess
	)
}

// Who besides the admin may use the apps. A person is their GitHub number, asks by signing in, and stays as the admin decided until the admin decides otherwise.
export class People extends Context.Service<People>()('@deslop/gateway/people/server/People', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const sessions = yield* Sessions
		const table = sql(Person.table)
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
			// Approves whoever waits or was refused, refuses whoever waits, or takes back an approval. All they have open ends as it is committed, and is let in anew where they still may.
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
					yield* decision === 'approve' ? sessions.tell : sessions.drop(UserId.make(id))
					yield* changed
				},
				sql.withTransaction,
				asAuthError('Cannot decide; no changes committed')
			),
			// Everyone the admin decides or decided about, whoever asked first on top, so a newcomer moves nobody from under a finger.
			list: Effect.fn('People.list')(function* (_admin: Admin) {
				return yield* SqlSchema.findAll({
					Request: Schema.Void,
					Result: Person,
					execute: () => sql`SELECT * FROM ${table} ORDER BY askedAt, id`
				})()
			}, asAuthError('Cannot list people'))
		}
	})
}) {
	static readonly migrations = peopleMigrations

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
