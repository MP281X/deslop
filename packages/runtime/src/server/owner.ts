import {Context, Equal, Layer, Option, PubSub, Struct} from 'effect'
import type {Redacted} from 'effect'

import type {ApnsToken} from '#shared/apns.ts'
import type {Caller, UserId} from '#shared/auth.ts'

// Whose copy of the app this is. Each person who may use it has the whole app to themselves: its database, files, live reads, background work and pushes. The owner's is the app's first, in the data directory itself, and does the work nobody asked for. An app whose callers share one copy keeps them apart by itself.
export class Owner extends Context.Service<
	Owner,
	{
		// Where this copy keeps its files.
		readonly directory: string
		// Whether everyone shares this copy.
		readonly everyone: boolean
		// The person it is of, none for the owner's.
		readonly person: Option.Option<UserId>
	}
>()('@deslop/runtime/server/owner') {}

// Tells every copy of the app of each phone that registered in one.
export class Phones extends Context.Service<
	Phones,
	PubSub.PubSub<{readonly person: Option.Option<UserId>; readonly token: Redacted.Redacted<ApnsToken>}>
>()('@deslop/runtime/server/owner/Phones') {
	static readonly layer = Layer.effect(this, PubSub.unbounded())
}

// The person a caller is, if they have a copy of the app to themselves: whoever may use it but the owner, its admins included.
export function personOf(caller: Caller) {
	if (caller.owner || (caller.kind !== 'user' && caller.kind !== 'admin')) return Option.none()
	return Option.map(caller.account, Struct.get('id'))
}

// Whether a caller who may use the app belongs in this copy.
export function isAtHome(owner: Owner['Service'], caller: Caller) {
	if (owner.everyone) return true
	const person = personOf(caller)
	return Option.isNone(owner.person) ? Option.isNone(person) : Equal.equals(owner.person, person)
}
