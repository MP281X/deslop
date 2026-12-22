import {DateTime, Function, Option, Schema} from 'effect'

import {Model} from 'effect/schema'

import {User} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {TailnetUserId} from '#tailnet/contract.ts'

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

// Where a link to one waiting request leads, from its notification or from T3 Code: to its row, which alone answers it.
export function requestPath(person: {readonly id: UserId; readonly requestedAt: Option.Option<DateTime.Utc>}) {
	const asked = Option.map(person.requestedAt, at => `&requested=${DateTime.toEpochMillis(at)}`)
	return `/?request=${encodeURIComponent(person.id)}${Option.getOrElse(asked, Function.constant(''))}`
}

export type RequestTime = typeof RequestTime.Type
// When a request was made, as the ids of its notice and its buttons write it.
export const RequestTime = Schema.FiniteFromString.pipe(Schema.decodeTo(Schema.DateTimeUtcFromMillis))
