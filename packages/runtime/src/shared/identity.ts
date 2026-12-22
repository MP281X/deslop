import {Array, DateTime, Effect, Option, Result, Schema, String, Struct, pipe} from 'effect'

import {Url} from 'effect/http'
import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcAdmin, RpcMember, RpcPublic, SessionId, User, UserId} from '#shared/auth.ts'
import {LocalCause} from '#shared/cause.ts'
import {Account as Caller} from '#shared/schema.ts'
import {TimeFrame} from '#shared/time.ts'

// Admins come from GITHUB_ADMINS; a member is someone the tailnet has seen or a GitHub account an admin allowed; anyone else who signed in from a browser waits for one.
export type Role = typeof Role.Type
export const Role = Schema.Literals(['Admin', 'Member', 'Waiting'])

export class Account extends Schema.Class<Account, {readonly brand: unique symbol}>('gateway/Account')({
	...User.fields,
	fullName: Schema.OptionFromOptionalKey(Schema.String),
	role: Role
}) {
	// Only a member or an admin is in; anyone else waits for an admin.
	static isIn(account: {readonly role: Role}) {
		return account.role !== 'Waiting'
	}
}

// A person returned after an admin decision, without session activity.
export class Person extends Schema.Class<Person, {readonly brand: unique symbol}>('gateway/Person')({
	...Account.fields,
	requestedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	since: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
}) {}

// Whether two times name the same request or membership: one asked for or given again is another.
export const isSameRequest = Option.makeEquivalence(DateTime.Equivalence)

export type PersonAct = typeof PersonAct.Type
export const PersonAct = Schema.Literals(['approve', 'deny', 'remove'])
// What an admin can do to someone in a role: answer a request, remove a member, nothing to an admin.
// The acts that cannot be undone, which ask first.
export type AskedAct = typeof AskedAct.Type
export const AskedAct = Schema.Literals(['deny', 'remove'])
// Each act's words and mark, the same on every surface.
export const ACTS = {
	approve: {destructive: false, label: 'Approve', symbol: 'checkmark'},
	deny: {destructive: true, label: 'Deny', symbol: 'xmark'},
	remove: {destructive: true, label: 'Remove', symbol: 'person.badge.minus'}
} as const satisfies Record<PersonAct, {readonly destructive: boolean; readonly label: string; readonly symbol: string}>

// The question before an act that cannot be undone: the word that confirms it, and what it does.
export const QUESTIONS = {
	deny: {confirm: 'Deny', note: 'Their request for access is declined.'},
	remove: {
		confirm: 'Remove',
		note: 'Their browser sessions end. Someone on the tailnet returns with their next request.'
	}
} as const satisfies Record<AskedAct, {readonly confirm: string; readonly note: string}>

export function actsFor(role: Role): readonly PersonAct[] {
	if (role === 'Waiting') return ['approve', 'deny']
	if (role === 'Member') return ['remove']
	return []
}

// What a person's browser sessions say of them: how many, how many made requests in the last day, and when the latest did.
export type PersonSessions = {
	readonly active: number
	readonly lastActive: Option.Option<DateTime.Utc>
	readonly total: number
}

// A person's sessions from when each last made a request, if it has.
export function personSessions(activity: readonly Option.Option<DateTime.Utc>[], now: DateTime.Utc) {
	const seen = Array.getSomes(activity)
	const dayAgo = DateTime.subtract(now, {days: 1})
	return {
		active: Array.length(Array.filter(seen, at => DateTime.isGreaterThan(at, dayAgo))),
		lastActive: Array.isReadonlyArrayNonEmpty(seen) ? Option.some(Array.max(seen, DateTime.Order)) : Option.none(),
		total: activity.length
	} satisfies PersonSessions
}

// A person as the people page lists them, with when each of their live browser sessions last made a request, if it has.
export class ListedPerson extends Schema.Class<ListedPerson, {readonly brand: unique symbol}>('gateway/ListedPerson')({
	...Person.fields,
	sessions: Schema.Array(Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis))
}) {
	// Up to two, of anyone with a name.
	static initials(person: {readonly fullName: Option.Option<string>; readonly name: string}) {
		return person.fullName.pipe(
			Option.getOrElse(() => person.name),
			String.trim,
			String.split(/\s+/u),
			Array.filter(String.isNonEmpty),
			Array.take(2),
			Array.map(word => String.toUpperCase(String.slice(word, 0, 1))),
			Array.join('')
		)
	}
}

export class AdmitParams extends Schema.Class<AdmitParams, {readonly brand: unique symbol}>('gateway/AdmitParams')({
	allow: Schema.Boolean,
	id: UserId,
	// Which of their requests this answers, so an answer that comes late never lands on a newer one.
	requestedAt: Person.fields.requestedAt
}) {}

export class PeopleReadError extends Schema.TaggedError<PeopleReadError, {readonly brand: unique symbol}>()(
	'PeopleReadError',
	{cause: LocalCause, message: Schema.String}
) {}

export const PeopleRpcs = RpcGroup.make(
	Rpc.make('people.watch', {error: PeopleReadError, stream: true, success: Schema.Array(ListedPerson)}).middleware(
		RpcAdmin
	),
	Rpc.make('people.admit', {error: AuthError, payload: AdmitParams, success: Person}).middleware(RpcAdmin),
	Rpc.make('people.remove', {
		error: AuthError,
		// Since when the member it was asked about has been in, so it never takes out someone let in again meanwhile. An iPhone app from before leaves it out.
		payload: {id: UserId, since: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis)},
		success: Person
	}).middleware(RpcAdmin)
).middleware(RpcMember)

// The account asking for itself, and whether this browser can sign out of it.
export class SignedAccount extends Schema.Class<SignedAccount, {readonly brand: unique symbol}>(
	'gateway/SignedAccount'
)({...Account.fields, signOut: Schema.Boolean}) {
	static of(account: Account, options: {readonly signOut: boolean}) {
		return SignedAccount.make({
			admin: account.admin,
			fullName: account.fullName,
			id: account.id,
			name: account.name,
			role: account.role,
			signOut: options.signOut
		})
	}

	static account(signed: SignedAccount) {
		return Account.make(Struct.omit(signed, ['signOut']))
	}

	// The caller as every app's runtime knows it, without Gateway's own role and name.
	static runtimeAccount(signed: SignedAccount) {
		return Caller.make({admin: signed.admin, id: signed.id, name: signed.name, signOut: signed.signOut})
	}
}

// Whoever asks for their own account is not yet a person the people's guard admits, so this one answers on its own.
export const IdentityRpcs = RpcGroup.make(
	Rpc.make('people.account', {error: AuthError, stream: true, success: SignedAccount})
).middleware(RpcPublic)

// A row of the sessions page; `current` marks the browser asking. `lastSeenAt` is its last accepted request, from which it ends after IDLE_DAYS.
export class ListedSession extends Model.Class<ListedSession>('ListedSession')({
	address: Model.FieldOption(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	current: Schema.Boolean,
	host: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	id: SessionId,
	lastActivityAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	lastSeenAt: Schema.DateTimeUtcFromMillis
}) {}

// What one session sent in one slot of a range, counted as the apps asked Gateway who the caller was; `at` is the slot's start.
export class SlotRequests extends Schema.Class<SlotRequests, {readonly brand: unique symbol}>('gateway/SlotRequests')({
	allowed: Schema.Int,
	at: Schema.DateTimeUtcFromMillis,
	denied: Schema.Int,
	session: SessionId
}) {}

// One revoke, named by the screen it was made on, so an Undo brings back only what that very revoke took.
export type RevokeId = typeof RevokeId.Type
export const RevokeId = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(64)), Schema.brand('RevokeId'))

export const SessionsRpcs = RpcGroup.make(
	// One sent without a name, as an iPhone app from before Undo does, ends the session all the same and has no Undo.
	Rpc.make('sessions.end', {
		error: AuthError,
		payload: {id: SessionId, revoke: Schema.OptionFromOptionalKey(RevokeId)},
		success: Schema.Void
	}),
	Rpc.make('sessions.watch', {error: AuthError, stream: true, success: Schema.Array(ListedSession)}),
	Rpc.make('sessions.requests', {
		error: AuthError,
		payload: {range: TimeFrame},
		stream: true,
		success: Schema.Array(SlotRequests)
	})
).middleware(RpcMember)

// A session ends this many days after its last accepted request.
export const IDLE_DAYS = 30

// How many minutes a slot holds in each range, and how many slots a range draws, including both partial days at the edges of a rolling month.
export const SLOT_MINUTES = {'1h': 1, '7d': 180, '10m': 1, '24h': 60, '30d': 1440} as const satisfies Record<
	TimeFrame,
	number
>
export const SLOTS = {'1h': 60, '7d': 56, '10m': 10, '24h': 24, '30d': 31} as const satisfies Record<TimeFrame, number>

export const DirectoryRpcs = PeopleRpcs.merge(SessionsRpcs, IdentityRpcs)

// Whether a return address must share the canonical origin (a local run) or sit under its parent domain.
export type ReturnOrigin = typeof ReturnOrigin.Type
export const ReturnOrigin = Schema.Literals(['local', 'public'])

export function parentDomain(canonical: string) {
	return pipe(new URL(canonical).hostname, String.split('.'), Array.drop(1), Array.join('.'))
}

// The parsed URL, not the string that was checked: parsing drops characters, such as a newline, that no Location header may carry.
export function returnTarget(next: string, canonical: string, mode: ReturnOrigin) {
	return pipe(
		Result.getSuccess(Url.fromString(next)),
		Option.filter(target => {
			if (!String.isEmpty(target.username) || !String.isEmpty(target.password)) return false
			if (mode === 'local') return target.origin === new URL(canonical).origin
			if (target.protocol !== 'https:') return false
			const domain = parentDomain(canonical)
			return target.hostname === domain || String.endsWith(target.hostname, `.${domain}`)
		}),
		Option.map(Struct.get('href'))
	)
}
