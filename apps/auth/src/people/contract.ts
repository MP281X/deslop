import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcAdmin, RpcMember, User, UserId} from '@deslop/runtime/shared/auth'
import {LocalCause} from '@deslop/runtime/shared/cause'

import {TailnetUserId} from '#tailnet/contract.ts'

// Admins come from GITHUB_ADMINS; a member is someone the tailnet has seen or a GitHub account an admin allowed; anyone else who signed in from a browser waits for one.
export type Role = typeof Role.Type
export const Role = Schema.Literals(['Admin', 'Member', 'Waiting'])

export class Account extends Schema.Class<Account, {readonly brand: unique symbol}>('auth/Account')({
	...User.fields,
	fullName: Schema.OptionFromOptionalKey(Schema.String),
	role: Role
}) {
	// Only a member or an admin is in; anyone else waits for an admin.
	static isIn(account: {readonly role: Role}) {
		return account.role !== 'Waiting'
	}
}

// A person as tools return them to the model, which never sees when anyone was last active.
export class Person extends Schema.Class<Person, {readonly brand: unique symbol}>('auth/Person')({
	...Account.fields,
	requestedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	since: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
}) {}

// A person as the people page lists them, with when each of their live browser sessions last made a request, if it has.
export class ListedPerson extends Schema.Class<ListedPerson, {readonly brand: unique symbol}>('auth/ListedPerson')({
	...Person.fields,
	sessions: Schema.Array(Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis))
}) {}

export class AdmitParams extends Schema.Class<AdmitParams, {readonly brand: unique symbol}>('auth/AdmitParams')({
	allow: Schema.Boolean,
	id: UserId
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
	Rpc.make('people.remove', {error: AuthError, payload: {id: UserId}, success: Person}).middleware(RpcAdmin)
).middleware(RpcMember)

export type MemberStatus = typeof MemberStatus.Type
export const MemberStatus = Schema.Literals(['Waiting', 'Allowed'])

// One row of `members`: a person who signed in or was seen on the tailnet, until an admin removes them or declines the only way they came.
export class Member extends Model.Class<Member>('Member')({
	fullName: Model.FieldOption(Schema.String),
	id: User.fields.id,
	name: User.fields.name,
	// When this browser request began waiting; older requests have no recorded time.
	requestedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	// When the person was first seen or first asked for access, then when an admin allowed their browser.
	since: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	// A browser's access, which only a GitHub sign-in asks for; none for someone seen only on the tailnet or declined.
	status: Model.FieldOption(MemberStatus),
	// The tailnet lets them in from their own devices, and apps acting for them, without an admin.
	tailnet: Schema.BooleanFromBit
}) {
	static readonly table = 'members'
}

// One row of `tailnet_bindings`: the GitHub account a tailnet user's first sighting resolved, until that person is removed.
export class Binding extends Model.Class<Binding>('Binding')({tailnetId: TailnetUserId, userId: User.fields.id}) {
	static readonly table = 'tailnet_bindings'
}
