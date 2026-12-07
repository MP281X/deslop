import {Array, Option, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {AuthError} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

// Ending the credentials this host uses, ending the shared session at Auth, and erasing offline data are separate facts.
export type SignOutOutcome = typeof SignOutOutcome.Type
const SignOutOutcome = Schema.Struct({
	cleanup: Schema.OptionFromOptionalKey(Schema.String),
	local: Schema.Literals(['ended', 'sealed', 'unconfirmed']),
	remote: Schema.Literals(['confirmed', 'not_needed', 'unconfirmed'])
})

export const ENDING = {local: 'unconfirmed', remote: 'unconfirmed'} satisfies SignOutOutcome

export type LocalSignOut = typeof LocalSignOut.Type
export const LocalSignOut = Schema.Struct({outcome: SignOutOutcome, sealed: Schema.Boolean})

export function signOutProblem(outcome: SignOutOutcome) {
	const remote = 'Auth did not confirm ending the shared session.'
	if (outcome.local === 'ended' && outcome.cleanup === undefined && outcome.remote === 'unconfirmed') {
		return `Signed out on this iPhone. ${remote}`
	}
	const problems = Array.getSomes([
		Option.liftPredicate(
			'This iPhone stopped using the session, but could not clear it from Keychain.',
			() => outcome.local === 'sealed'
		),
		Option.fromUndefinedOr(outcome.cleanup),
		Option.liftPredicate(remote, () => outcome.remote === 'unconfirmed')
	])
	if (Array.isArrayEmpty(problems)) return undefined
	return Array.join(problems, ' ')
}

export function signOutPresentation(
	account: AsyncResult.AsyncResult<Account, AuthError>,
	outcome: Option.Option<SignOutOutcome>
) {
	const text = Option.getOrUndefined(Option.map(outcome, signOutProblem))
	if (AsyncResult.isSuccess(account)) return {problem: text, signOutGate: undefined}
	return {problem: undefined, signOutGate: text}
}
