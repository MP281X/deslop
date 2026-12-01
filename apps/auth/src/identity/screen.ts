import {Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ToolbarAction} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'

import {AuthReadFailure, readValue} from '#reads'

import {SignedAccount} from '#identity/contract.ts'

const AccountRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Option(SignedAccount)})
export type AccountRead = typeof AccountRead.Type

// The signed-in account and Auth’s own sign-in, with the messages that fill them.
export const identityFields = {account: AccountRead, signInError: Schema.optional(Schema.String)}
export const identityMessages = {Account: {result: AccountRead}, SignIn: {}, SignInFailed: {error: AuthError}}

export function signed(result: AccountRead) {
	return pipe(readValue(result), Option.flatten, Option.getOrUndefined)
}

export const signOutAction = {
	id: 'sign-out',
	label: 'Sign out',
	symbol: 'rectangle.portrait.and.arrow.right'
} satisfies ToolbarAction

export function showSignOut(viewer?: SignedAccount) {
	if (viewer?.signOut !== true) return []
	return [signOutAction]
}

export function accessState(account: AccountRead, viewer?: SignedAccount) {
	if (viewer?.role === 'Waiting') return 'waiting'
	// Auth shows its own sign-in for a refused account, rather than a shell gate.
	if (AsyncResult.isFailure(account) && isDeniedCause(account.cause)) return 'sign-in'
	if (Option.exists(readValue(account), Option.isNone)) return 'sign-in'
	return 'refused'
}
