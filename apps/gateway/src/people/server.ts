import {
	Array,
	Clock,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Layer,
	Number,
	Option,
	Order,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, AuthReason, GitHubId, GitHubIdFromString, UserId} from '@deslop/runtime/shared/auth'
import type {Admin} from '@deslop/runtime/shared/auth'
import type {AdmitParams, Role} from '@deslop/runtime/shared/identity'
import {Person, ListedPerson, PeopleReadError} from '@deslop/runtime/shared/identity'

import {Binding, Member, MemberStatus} from './contract.ts'
import {peopleMigrations} from './migrations.ts'

import {Sessions} from '#sessions/server.ts'
import {TailnetUserId} from '#tailnet/contract.ts'

const ROLE_ORDER = {Admin: 1, Member: 2, Waiting: 0} satisfies Record<Role, number>

// GitHub ids from GITHUB_ADMINS; a local install with none named treats the developer as the admin.
export const adminIds = Effect.gen(function* () {
	const listed = Config.Array(GitHubIdFromString, 'GITHUB_ADMINS')
	if (Option.isNone((yield* Origins).domain)) return yield* Config.withDefault(listed, [GitHubId.make(0)])
	return yield* listed
})

// Who is asking: a browser with a session, or the tailnet and an app acting for someone.
export type Entry = typeof Entry.Type
export const Entry = Schema.Literals(['browser', 'tailnet'])

export function isAdmin(admins: readonly GitHubId[], id: UserId) {
	return Array.some(admins, admin => `github:${admin}` === id)
}

// What decides whether a stored person is let in; an admin is one by GITHUB_ADMINS alone, never by a stored answer.
export const memberAccessFields = {status: Schema.OptionFromNullOr(MemberStatus), tailnet: Schema.BooleanFromBit}
export type MemberAccess = Schema.Struct.Type<typeof memberAccessFields>

// A browser enters only once an admin allowed it; the tailnet, and an app acting for someone, need only a tailnet sighting.
function isLetIn(member: MemberAccess, entry: Entry) {
	return Option.contains(member.status, 'Allowed') || (entry === 'tailnet' && member.tailnet)
}

export const authorizeMember = Effect.fn('People.authorizeMember')(function* (
	admins: readonly GitHubId[],
	id: UserId,
	row: Option.Option<Member>,
	entry: Entry
) {
	if (isAdmin(admins, id)) {
		return {admin: true, id, name: Option.match(row, {onNone: () => id, onSome: member => member.name})}
	}
	return yield* pipe(
		row,
		Option.filter(member => isLetIn(member, entry)),
		Option.match({
			onNone: () =>
				AuthError.make({
					message: 'An admin has not allowed this account yet',
					reason: AuthReason.cases.Refused.make({})
				}),
			onSome: member => Effect.succeed({admin: false, id: member.id, name: member.name})
		})
	)
})

export function roleOf(admins: readonly GitHubId[], id: UserId, row: Option.Option<MemberAccess>, entry: Entry) {
	if (isAdmin(admins, id)) return 'Admin' as const
	if (Option.exists(row, found => isLetIn(found, entry))) return 'Member' as const
	return 'Waiting' as const
}

// A stored person's facts, as an admin's write returns them and the list shows them.
function personFields(admins: readonly GitHubId[], row: Member) {
	const listed = Option.contains<MemberStatus>(row.status, 'Waiting') ? ('Waiting' as const) : ('Member' as const)
	return {
		admin: isAdmin(admins, row.id),
		...Struct.pick(row, ['id', 'name']),
		fullName: Option.filter(row.fullName, String.isNonEmpty),
		requestedAt: row.requestedAt,
		// People lists someone as waiting only while their browser asks, whatever the tailnet lets them do.
		role: isAdmin(admins, row.id) ? ('Admin' as const) : listed,
		since: row.since
	}
}

function personOf(admins: readonly GitHubId[], row: Member) {
	return Person.make(personFields(admins, row))
}

// Requests use their own dates; other accounts and tied requests keep the order of the rows.
const roleOrder = Order.mapInput(Number.Order, (person: ListedPerson) => ROLE_ORDER[person.role])
const newestRequest = Order.mapInput(Order.flip(Number.Order), (person: ListedPerson) =>
	pipe(
		person.requestedAt,
		Option.orElse(() => person.since),
		Option.map(DateTime.toEpochMillis),
		Option.getOrElse(() => -Infinity)
	)
)

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly people: never
	}
}
export class People extends Context.Service<
	People,
	{
		readonly admit: (params: AdmitParams, admin: Admin) => Effect.Effect<Person, AuthError>
		readonly bind: (tailnetId: TailnetUserId, id: UserId) => Effect.Effect<void, AuthError>
		readonly bound: (tailnetId: TailnetUserId) => Effect.Effect<Option.Option<Member>, AuthError>
		readonly find: (id: UserId) => Effect.Effect<Option.Option<Member>, AuthError>
		readonly list: (admin: Admin) => Effect.Effect<ListedPerson[], PeopleReadError>
		readonly register: (
			user: {readonly id: UserId; readonly name: string},
			fullName: Option.Option<string>,
			tailnet: boolean
		) => Effect.Effect<Member, AuthError>
		readonly remove: (id: UserId, admin: Admin) => Effect.Effect<Person, AuthError>
		readonly watch: (admin: Admin) => Stream.Stream<readonly ListedPerson[], PeopleReadError>
	}
>()('@deslop/gateway/people/server/People') {
	static readonly migrations = peopleMigrations

	static readonly layer = Layer.provide(
		Layer.effect(
			People,
			Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const admins = yield* adminIds
				const reactivity = yield* Reactivity.Reactivity
				const sessions = yield* Sessions
				const table = sql(Member.table)
				const bindings = sql(Binding.table)
				// Provided outside each transaction, which defers its invalidations until the commit.
				const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)
				const mutate = Reactivity.mutation(['people', 'sessions'])
				const findRow = SqlSchema.findOneOption({
					Request: UserId,
					Result: Member,
					execute: id => sql`SELECT * FROM ${table} WHERE id = ${id}`
				})
				const find = Effect.fn('People.find')(findRow, asAuthError('Cannot read the person'))
				function existing(id: UserId) {
					return Effect.flatMap(find(id), Effect.fromOption)
				}
				const all = SqlSchema.findAll({
					Request: Schema.Void,
					Result: Member,
					execute: () => sql`SELECT * FROM ${table} ORDER BY since DESC, rowid DESC`
				})
				const upsert = SqlSchema.void({
					Request: Member.insert,
					execute: row =>
						sql`INSERT INTO ${table} ${sql.insert(row)} ON CONFLICT (id) DO UPDATE SET name = excluded.name, fullName = excluded.fullName, requestedAt = excluded.requestedAt, status = excluded.status, tailnet = excluded.tailnet`
				})
				const boundRow = SqlSchema.findOneOption({
					Request: TailnetUserId,
					Result: Member,
					execute: tailnetId =>
						sql`SELECT ${table}.* FROM ${table} JOIN ${bindings} ON ${bindings}.userId = ${table}.id WHERE ${bindings}.tailnetId = ${tailnetId}`
				})
				const removeRow = Effect.fnUntraced(function* (id: UserId) {
					yield* sessions.forgetPerson(id)
					// The next sighting of their tailnet user resolves it again; one whose lookup was already under way binds what that lookup answers.
					yield* sql`DELETE FROM ${bindings} WHERE userId = ${id}`
					yield* sql`DELETE FROM ${table} WHERE id = ${id}`
				})
				const list = Effect.fn('People.list')(
					function* (_admin: Admin) {
						const activity = Array.groupBy(yield* sessions.live, Struct.get('userId'))
						function sessionsOf(id: UserId) {
							return Array.map(activity[id] ?? [], Struct.get('lastActivityAt'))
						}
						const known = Array.map(yield* all(), row =>
							ListedPerson.make({...personFields(admins, row), sessions: sessionsOf(row.id)})
						)
						const knownIds = HashSet.fromIterable(Array.map(known, person => person.id))
						return Array.sort(
							[
								...pipe(
									admins,
									Array.filter(id => !HashSet.has(knownIds, `github:${id}`)),
									Array.map(id =>
										ListedPerson.make({
											admin: true,
											fullName: Option.none(),
											id: UserId.make(`github:${id}`),
											name: `GitHub ${id}`,
											requestedAt: Option.none(),
											role: 'Admin',
											sessions: sessionsOf(UserId.make(`github:${id}`)),
											since: Option.none()
										})
									)
								),
								...known
							],
							Order.combine(roleOrder, (a, b) => {
								if (a.role !== 'Waiting') return 0
								return newestRequest(a, b)
							})
						)
					},
					Effect.mapError(cause => PeopleReadError.make({cause: Option.some(cause), message: 'Cannot read people'}))
				)
				return People.of({
					admit: Effect.fn('People.admit')(
						function* (params) {
							const row = yield* existing(params.id)
							if (!Option.contains(row.status, 'Waiting') || isAdmin(admins, row.id)) {
								return yield* AuthError.make({
									message: 'This account is not asking for access',
									reason: AuthReason.cases.Failed.make({})
								})
							}
							if (params.allow) {
								yield* sql`UPDATE ${table} SET status = 'Allowed', requestedAt = NULL, since = ${yield* Clock.currentTimeMillis} WHERE id = ${params.id}`
							} else if (row.tailnet) {
								// Declining takes back only what the browser asked for: the tailnet still lets them in.
								yield* sessions.forgetPerson(params.id)
								yield* sql`UPDATE ${table} SET status = NULL, requestedAt = NULL WHERE id = ${params.id}`
							} else {
								yield* removeRow(params.id)
							}
							return personOf(admins, yield* params.allow || row.tailnet ? existing(params.id) : Effect.succeed(row))
						},
						mutate,
						sql.withTransaction,
						withReactivity,
						asAuthError('Cannot answer the access request')
					),
					bind: Effect.fn('People.bind')(function* (tailnetId, id) {
						// Only a person still here is bound, and a first binding is never replaced.
						yield* sql`INSERT INTO ${bindings} (tailnetId, userId) SELECT ${tailnetId}, id FROM ${table} WHERE id = ${id} ON CONFLICT DO NOTHING`
					}, asAuthError('Cannot bind the tailnet user')),
					bound: Effect.fn('People.bound')(boundRow, asAuthError('Cannot read the tailnet user')),
					find,
					list,
					register: Effect.fn('People.register')(
						function* (user, profileName, tailnet) {
							// An empty name is stored as none, so it is compared as none: an unchanged person costs no write.
							const fullName = Option.filter(profileName, String.isNonEmpty)
							const row = yield* find(user.id)
							// A GitHub sign-in asks an admin to allow the browser; a tailnet sighting leaves that answer as it is.
							const unanswered = tailnet
								? Option.flatMap(row, member => member.status)
								: Option.some('Waiting' as const)
							// Only an admin's answer is stored: GITHUB_ADMINS lets an admin in while listed, and asks for nothing.
							const status = Option.exists(row, member => Option.contains(member.status, 'Allowed'))
								? Option.some('Allowed' as const)
								: Option.filter(unanswered, () => !isAdmin(admins, user.id))
							const seen = tailnet || Option.exists(row, member => member.tailnet)
							if (
								Option.exists(
									row,
									member =>
										member.name === user.name &&
										Option.getOrUndefined(member.fullName) === Option.getOrUndefined(fullName) &&
										Option.getOrUndefined(member.status) === Option.getOrUndefined(status) &&
										member.tailnet === seen
								)
							) {
								return yield* Effect.fromOption(row)
							}
							const now = Option.some(yield* DateTime.now)
							yield* mutate(
								upsert({
									fullName,
									id: user.id,
									name: user.name,
									requestedAt: Option.contains<MemberStatus>(status, 'Waiting')
										? Option.match(row, {
												onNone: () => now,
												onSome: member => {
													if (Option.contains(member.status, 'Waiting')) return member.requestedAt
													return now
												}
											})
										: Option.none(),
									since: now,
									status,
									tailnet: seen
								})
							)
							return yield* existing(user.id)
						},
						sql.withTransaction,
						withReactivity,
						asAuthError('Cannot register the person')
					),
					remove: Effect.fn('People.remove')(
						function* (id) {
							if (isAdmin(admins, id)) {
								return yield* AuthError.make({
									message: 'Admins cannot be removed',
									reason: AuthReason.cases.Refused.make({})
								})
							}
							const row = yield* existing(id)
							// Only a member is removed; a request is answered with Deny, which keeps what the tailnet lets them do.
							if (personOf(admins, row).role !== 'Member') {
								return yield* AuthError.make({
									message: 'This account is asking for access; deny the request instead',
									reason: AuthReason.cases.Failed.make({})
								})
							}
							yield* removeRow(id)
							return personOf(admins, row)
						},
						mutate,
						sql.withTransaction,
						withReactivity,
						asAuthError('Cannot remove the person; no changes committed')
					),
					// A person's sessions refresh as they sign in or out, and their activity each minute.
					watch: admin =>
						sql.reactive(['people', 'sessions'], list(admin)).pipe(
							Stream.merge(
								// Activity moves without a write to people or sessions, so it is read again each minute.
								Stream.tick(Duration.minutes(1)).pipe(
									Stream.drop(1),
									Stream.mapEffect(() => list(admin))
								)
							),
							Stream.changesWith(Schema.toEquivalence(Schema.Array(ListedPerson))),
							Stream.buffer({capacity: 1, strategy: 'sliding'})
						)
				})
			})
		),
		People.migrations
	)
}

export const pendingApprovals = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const admins = yield* adminIds
	return pipe(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({id: UserId, requestedAt: Schema.DateTimeUtcFromMillis}),
			execute: () => sql`SELECT id, requestedAt FROM members WHERE status = 'Waiting' AND requestedAt IS NOT NULL`
		})(),
		Array.filter(row => !isAdmin(admins, row.id)),
		Array.map(row => `approval:${DateTime.formatIso(row.requestedAt)}`)
	)
})
