import {Schema, Struct} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {AuthError, RpcPublic} from '@deslop/runtime/shared/auth'
import {Account as Caller} from '@deslop/runtime/shared/schema'

import {Account} from '#people/contract.ts'

// The account asking for itself, and whether this browser can sign out of it.
export class SignedAccount extends Schema.Class<SignedAccount, {readonly brand: unique symbol}>('auth/SignedAccount')({
	...Account.fields,
	signOut: Schema.Boolean
}) {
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

	// The caller as every app's runtime knows it, without Auth's own role and name.
	static runtimeAccount(signed: SignedAccount) {
		return Caller.make({admin: signed.admin, id: signed.id, name: signed.name, signOut: signed.signOut})
	}
}

// Whoever asks for their own account is not yet a person the people's guard admits, so this one answers on its own.
export const IdentityRpcs = RpcGroup.make(
	Rpc.make('people.account', {error: AuthError, stream: true, success: SignedAccount})
).middleware(RpcPublic)
