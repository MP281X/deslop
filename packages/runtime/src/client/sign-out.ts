import {Array, Cause, Effect, Option, Schedule, Schema, pipe} from 'effect'

import {HttpClientError} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'

import type {SignOutAccount} from '@deslop/components/model'

import type {AuthError} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

// Ending the credentials this host uses, ending the shared session at Auth, and erasing offline data are separate facts.
export type SignOutOutcome = typeof SignOutOutcome.Type
const SignOutOutcome = Schema.Struct({
	cleanup: Schema.OptionFromOptionalKey(Schema.String),
	local: Schema.Literals(['ended', 'sealed', 'unconfirmed']),
	remote: Schema.Literals(['confirmed', 'not_needed', 'unconfirmed'])
})

export const ENDING = {cleanup: Option.none(), local: 'unconfirmed', remote: 'unconfirmed'} satisfies SignOutOutcome

export type LocalSignOut = typeof LocalSignOut.Type
export const LocalSignOut = Schema.Struct({outcome: SignOutOutcome, sealed: Schema.Boolean})

// Asks Auth again when the sign-out request timed out or never connected, 2 seconds later and doubling, five times: an unconfirmed sign-out mends itself, never by a button. An answer, even a refusal, is final.
export function askAgainUnanswered<A, R>(
	ask: Effect.Effect<A, Cause.TimeoutError | HttpClientError.HttpClientError, R>
) {
	return Effect.retry(ask, {
		schedule: Schedule.exponential('2 seconds'),
		times: 5,
		while: error => Cause.isTimeoutError(error) || error.reason instanceof HttpClientError.TransportError
	})
}

export function signOutProblem(outcome: SignOutOutcome) {
	const remote = 'Auth did not confirm ending the shared session.'
	if (outcome.local === 'ended' && Option.isNone(outcome.cleanup) && outcome.remote === 'unconfirmed') {
		return Option.some(`Signed out on this iPhone. ${remote}`)
	}
	const problems = Array.getSomes([
		Option.liftPredicate(
			'This iPhone stopped using the session, but could not clear it from Keychain.',
			() => outcome.local === 'sealed'
		),
		outcome.cleanup,
		Option.liftPredicate(remote, () => outcome.remote === 'unconfirmed')
	])
	if (Array.isArrayEmpty(problems)) return Option.none()
	return Option.some(Array.join(problems, ' '))
}

export function signOutPresentation(
	account: AsyncResult.AsyncResult<Account, AuthError>,
	outcome: Option.Option<SignOutOutcome>
) {
	const text = Option.flatMap(outcome, signOutProblem)
	if (AsyncResult.isSuccess(account)) return {problem: text, signOutGate: Option.none<string>()}
	return {problem: Option.none<string>(), signOutGate: text}
}

// Who the account menu offers to sign out: the account read, when it may end its session, else a saved session's account, its name not read yet.
export function signOutAccount(options: {
	readonly account: AsyncResult.AsyncResult<Account, unknown>
	readonly saved: boolean
}) {
	return pipe(
		AsyncResult.value(options.account),
		Option.filter(viewer => viewer.signOut),
		Option.map(viewer => viewer.name),
		Option.orElse(() => (options.saved ? Option.some<SignOutAccount>(true) : Option.none()))
	)
}
