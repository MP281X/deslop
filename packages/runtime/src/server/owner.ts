import {Context, Layer, Option, PubSub} from 'effect'
import type {Redacted} from 'effect'

import type {ApnsToken} from '#shared/apns.ts'
import type {Caller, UserId} from '#shared/auth.ts'

// Whose copy of the app this is. Each approved person has the whole app to themselves: its database, files, live reads, background work and pushes. The admin's is the app's first, in the data directory itself, and does the work nobody asked for. An app whose callers share one copy keeps them apart by itself.
export class Owner extends Context.Service<
	Owner,
	{
		// Where this copy keeps its files.
		readonly directory: string
		// Whether everyone shares this copy.
		readonly everyone: boolean
		// The approved person it is of, none for the admin's.
		readonly person: Option.Option<UserId>
	}
>()('@deslop/runtime/server/owner') {}

// Tells every copy of the app of each phone that registered in one.
export class Phones extends Context.Service<
	Phones,
	PubSub.PubSub<{
		readonly person: Option.Option<UserId>
		readonly starts: Option.Option<string>
		readonly token: Redacted.Redacted<ApnsToken>
	}>
>()('@deslop/runtime/server/owner/Phones') {
	static readonly layer = Layer.effect(this, PubSub.unbounded())
}

// Whether a caller who may use the app belongs in this copy.
export function isAtHome(owner: Owner['Service'], caller: Caller) {
	if (owner.everyone) return true
	return Option.match(owner.person, {
		onNone: () => caller.kind !== 'user',
		onSome: id => caller.kind === 'user' && Option.exists(caller.account, account => account.id === id)
	})
}
