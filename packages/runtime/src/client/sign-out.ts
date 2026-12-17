import {Array, Cause, Effect, Option, Schedule, Schema, Struct, pipe} from 'effect'

import {HttpClientError} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'

import type {SignOutAccount} from '@deslop/components/model'

import type {AuthError} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

// Ending the credentials this host uses, ending the shared session at Gateway, and erasing offline data are separate facts.
export class SignOutOutcome extends Schema.Class<SignOutOutcome, {readonly brand: unique symbol}>(
	'runtime/SignOutOutcome'
)({
	cleanup: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	local: Schema.Literals(['ended', 'sealed', 'unconfirmed']),
	remote: Schema.Literals(['confirmed', 'not_needed', 'unconfirmed'])
}) {
	// What a sign-out is remembered as while nothing about it is confirmed yet.
	static readonly ending = SignOutOutcome.make({local: 'unconfirmed', remote: 'unconfirmed'})

	// What the person still has to know, none once everything ended.
	static problem(this: void, outcome: SignOutOutcome) {
		const remote = 'Gateway did not confirm ending the shared session.'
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
}

// Kept on the device so a sign-out survives a relaunch until it is confirmed.
export class LocalSignOut extends Schema.Class<LocalSignOut, {readonly brand: unique symbol}>('runtime/LocalSignOut')({
	outcome: SignOutOutcome,
	sealed: Schema.Boolean
}) {}

// Asks Gateway again when the sign-out request timed out or never connected, 2 seconds later and doubling, five times: an unconfirmed sign-out mends itself, never by a button. An answer, even a refusal, is final.
export function askAgainUnanswered<A, R>(
	ask: Effect.Effect<A, Cause.TimeoutError | HttpClientError.HttpClientError, R>
) {
	return Effect.retry(ask, {
		schedule: Schedule.exponential('2 seconds'),
		times: 5,
		while: error => Cause.isTimeoutError(error) || error.reason instanceof HttpClientError.TransportError
	})
}

export function signOutPresentation(
	account: AsyncResult.AsyncResult<Account, AuthError>,
	outcome: Option.Option<SignOutOutcome>
) {
	const text = Option.flatMap(outcome, SignOutOutcome.problem)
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
		Option.filter(Struct.get('signOut')),
		Option.map(Struct.get('name')),
		Option.orElse(() => (options.saved ? Option.some<SignOutAccount>(true) : Option.none()))
	)
}
