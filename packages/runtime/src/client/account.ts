import {Struct, Cause, Clock, Duration, Effect, MutableRef, Option, Predicate, Result, Schedule, pipe} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {Headers, HttpClientResponse} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {UNDO_SHOWN} from '@deslop/components/undo'

import {accountState} from '#client/account-state.ts'
import {isOutOfReach, needsSignInCause} from '#client/live-stream.ts'
import {SignOutOutcome} from '#client/sign-out.ts'
import type {SnapshotHostOptions} from '#client/snapshot.ts'
import {AuthError, AuthReason, isDenied, outageUnlessRefused} from '#shared/auth.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {ACCOUNT_PATH, Account} from '#shared/schema.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

// Both clients distinguish a refusal from an outage, which must keep retrying.
export function readAccount(origin: string, headers: Headers.Input) {
	return pipe(
		fetchDecoded(
			HttpClientRequest.get(`${origin}${ACCOUNT_PATH}`, {headers}),
			Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
				if (response.status === 401) {
					return yield* AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})})
				}
				if (response.status === 403) {
					return yield* AuthError.make({message: 'This account is refused', reason: AuthReason.cases.Refused.make({})})
				}
				return yield* okJson(Account)(response)
			}),
			'10 seconds'
		),
		outageUnlessRefused('The server could not be reached')
	)
}

export type AccountHost<R = never> = {
	readonly acceptSignIn: Effect.Effect<Option.Option<Effect.Effect<void, AuthError>>, AuthError>
	readonly endSession: Effect.Effect<SignOutOutcome, never, R>
	readonly hasSession: Option.Option<Effect.Effect<boolean, AuthError>>
	readonly leavesForSignIn: boolean
	readonly read: Effect.Effect<Account, AuthError, R>
	readonly recordFirstValue: Option.Option<(value: FirstValue) => Effect.Effect<void>>
	readonly snapshot: Option.Option<SnapshotHostOptions>
}

// The time Undo is offered, and a moment for it to arrive.
const UNDO_ARRIVES = Duration.sum(UNDO_SHOWN, Duration.seconds(2))

const unavailable = AuthError.make({
	message: 'Account change in progress',
	reason: AuthReason.cases.Unavailable.make({})
})
const signedOut = AsyncResult.failure<Account, AuthError>(
	Cause.fail(AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})}))
)

export function accountLifecycle(host: AccountHost, registry: AtomRegistry.AtomRegistry, forgetReads: () => void) {
	const state = accountState(host, registry, forgetReads)

	const refuse = Effect.fnUntraced(function* (
		error: AuthError,
		kept: Option.Option<Account>,
		options: {readonly saved: boolean}
	) {
		const failed = AsyncResult.failure<Account, AuthError>(Cause.fail(error))
		if (!isDenied(error)) {
			if (Option.contains(MutableRef.get(state.locallySignedOut), true)) {
				registry.set(state.currentAtom, signedOut)
				return
			}
			registry.set(
				state.currentAtom,
				registry.get(state.blockedAtom)
					? failed
					: Option.match(kept, {onNone: () => failed, onSome: AsyncResult.success})
			)
			return
		}
		const clearSnapshot = Option.isSome(state.snapshots)
		if (Option.isSome(kept) || (clearSnapshot && MutableRef.get(state.copyAllowed))) state.verify()
		const expected = registry.get(state.credentialsAtom)
		if (clearSnapshot) yield* state.clearCopy
		const outcome = Option.getOrUndefined(registry.get(state.outcomeAtom))
		if (
			Predicate.isTagged(error.reason, 'SignIn') &&
			registry.get(state.sealedAtom) &&
			Predicate.isNotUndefined(outcome)
		) {
			yield* state.rememberSignOut(outcome, {sealed: false})
		}
		if (!state.isCurrent(expected)) return
		Atom.batch(() => {
			registry.set(state.savedSessionAtom, options.saved)
			registry.set(state.verifyingAtom, false)
			if (Predicate.isTagged(error.reason, 'SignIn')) registry.set(state.sealedAtom, false)
			registry.set(state.currentAtom, failed)
		})
	})

	const approve = Effect.fnUntraced(function* (answer: Account, kept: Option.Option<Account>, timing: FirstValue) {
		if (registry.get(state.sealedAtom) && answer.signOut) return
		const replaces = Option.exists(
			kept,
			old => old.id !== answer.id || old.admin !== answer.admin || old.signOut !== answer.signOut
		)
		const differentCopy = Option.exists(MutableRef.get(state.copiedFrom), owner => owner !== answer.id)
		const admitted = Option.exists(AsyncResult.error(registry.get(state.currentAtom)), isDenied)
		if (replaces || admitted || differentCopy) state.verify()
		const expected = registry.get(state.credentialsAtom)
		if (replaces || differentCopy) yield* state.clearCopy
		yield* state.clearSignOut
		if (!state.isCurrent(expected)) return
		Atom.batch(() => {
			MutableRef.set(state.confirmed, Option.some(answer))
			if (Option.isSome(state.snapshots)) MutableRef.set(state.copiedFrom, Option.some(answer.id))
			registry.set(state.currentAtom, AsyncResult.success(answer))
			registry.set(state.savedSessionAtom, false)
			registry.set(state.sealedAtom, false)
			registry.set(state.verifyingAtom, false)
		})
		if (!Option.contains(MutableRef.get(state.measured), expected)) {
			MutableRef.set(state.measured, Option.some(expected))
			if (Option.isSome(host.recordFirstValue)) yield* host.recordFirstValue.value(timing)
			else yield* (yield* FirstValueSink)(timing)
		}
	})

	const settle = Effect.fnUntraced(function* (
		expected: number,
		answer: Result.Result<Account, AuthError>,
		options: {readonly saved: boolean},
		timing: FirstValue
	) {
		if (!state.isCurrent(expected)) return
		const kept = yield* state.keptAccount
		if (!state.isCurrent(expected)) return
		yield* Result.match(answer, {
			onFailure: error => refuse(error, kept, options),
			onSuccess: account => approve(account, kept, timing)
		})
	})

	const restoreSignOut = Effect.fnUntraced(function* (expected: number) {
		const store = Option.getOrUndefined(state.localSignOut)
		if (expected !== 0 || Option.isSome(MutableRef.get(state.locallySignedOut)) || Predicate.isUndefined(store)) return
		const marker = yield* Effect.map(store.read, Option.getOrUndefined)
		if (!state.isCurrent(expected)) return
		MutableRef.set(state.locallySignedOut, Option.some(Predicate.isNotUndefined(marker)))
		if (Predicate.isUndefined(marker)) return
		Atom.batch(() => {
			registry.set(state.outcomeAtom, Option.some(marker.outcome))
			registry.set(state.sealedAtom, marker.sealed)
			registry.set(state.currentAtom, signedOut)
		})
	})

	// The sign-in whose page a change at Gateway emptied: an Undo may still bring it back, so a refusal is not the last word yet.
	const readmitted = MutableRef.make(Option.none<number>())
	const signInRequestedAtom = Atom.make(false)

	// Asks for a sign-in unless this device just signed out itself. A page that leaves for it by itself could not come back on an Undo, so it leaves only once none can arrive.
	function requestSignIn() {
		if (Option.isSome(registry.get(state.outcomeAtom))) return
		if (Option.contains(MutableRef.get(readmitted), registry.get(state.credentialsAtom))) return
		registry.set(signInRequestedAtom, true)
	}

	const checkAccount = Effect.fnUntraced(function* (expected: number) {
		if (yield* Effect.isFailure(restoreSignOut(expected))) {
			if (!state.isCurrent(expected)) return false
			registry.set(
				state.currentAtom,
				AsyncResult.failure(
					Cause.fail(
						AuthError.make({
							message: 'Could not check the local sign-out',
							reason: AuthReason.cases.Unavailable.make({})
						})
					)
				)
			)
			return true
		}
		const start = yield* Clock.currentTimeNanos
		const answer = yield* Effect.result(host.read)
		const end = yield* Clock.currentTimeNanos
		if (state.isCurrent(expected)) {
			registry.set(state.reachableAtom, !(Result.isFailure(answer) && isOutOfReach(answer.failure)))
		}
		const saved = yield* Result.isFailure(answer) &&
		isDenied(answer.failure) &&
		!Predicate.isTagged(answer.failure.reason, 'SignIn')
			? state.refusedSession
			: Effect.succeed(false)
		yield* state.commits.withPermit(
			Effect.uninterruptible(settle(expected, answer, {saved}, {end, method: Option.some('account.read'), start}))
		)
		if (!state.isCurrent(expected) || Result.isSuccess(answer)) return false
		if (isDenied(answer.failure)) return Option.contains(MutableRef.get(readmitted), expected) && 'refused'
		// A page that shows nothing until its caller is named again keeps asking, copy or not.
		return Option.isSome(state.snapshots) || registry.get(state.verifyingAtom)
	})

	const checkAtom = Atom.keepAlive(
		Atom.make(
			Effect.suspend(() => {
				if (registry.get(state.changingAtom)) return Effect.void
				const expected = registry.get(state.credentialsAtom)
				MutableRef.set(state.checking, Option.some(expected))
				return checkAccount(expected).pipe(
					Effect.repeat($ =>
						Schedule.while($(Schedule.spaced('2 seconds')), step =>
							step.input === 'refused' ? step.elapsed < Duration.toMillis(UNDO_ARRIVES) : step.input
						)
					),
					Effect.tap(() =>
						Effect.sync(() => {
							if (!Option.contains(MutableRef.get(readmitted), expected) || !state.isCurrent(expected)) return
							MutableRef.set(readmitted, Option.none())
							const current = registry.get(state.currentAtom)
							if (AsyncResult.isFailure(current) && needsSignInCause(current.cause)) requestSignIn()
						})
					),
					Effect.ensuring(
						Effect.sync(() => {
							if (Option.contains(MutableRef.get(state.checking), expected)) {
								MutableRef.set(state.checking, Option.none())
							}
						})
					)
				)
			})
		)
	)

	function check() {
		if (!registry.get(state.changingAtom)) registry.refresh(checkAtom)
	}

	const accountAtom = Atom.readable(
		get => {
			get(checkAtom)
			return get(state.currentAtom)
		},
		() => check()
	)

	function startChange() {
		Atom.batch(() => {
			registry.set(state.changingAtom, true)
			registry.set(state.verifyingAtom, false)
			state.advance()
		})
	}

	function finishChange() {
		registry.set(state.changingAtom, false)
		check()
	}

	const retireForSignIn = Effect.gen(function* () {
		if (Option.isSome(yield* state.clearCopy)) {
			return yield* AuthError.make({
				message: 'Could not clear offline data before signing in.',
				reason: AuthReason.cases.Unavailable.make({})
			})
		}
	})

	const leaveForSignIn = Effect.gen(function* () {
		startChange()
		return yield* Effect.ensuring(
			Effect.gen(function* () {
				yield* state.commits.withPermit(
					Effect.uninterruptible(
						Effect.andThen(
							retireForSignIn,
							Effect.mapError(state.forgetSignOut, cause =>
								AuthError.make({
									cause: Option.some(cause),
									message: 'Could not clear offline data before signing in.',
									reason: AuthReason.cases.Unavailable.make({})
								})
							)
						)
					)
				)
				return yield* Effect.as(host.acceptSignIn, false)
			}),
			Effect.sync(finishChange)
		)
	})

	return {
		account: accountAtom,
		authenticate: Effect.gen(function* () {
			if (registry.get(state.changingAtom)) return false
			if (!registry.get(state.sealedAtom)) registry.set(state.outcomeAtom, Option.none())
			if (host.leavesForSignIn) return yield* leaveForSignIn
			const expected = registry.get(state.credentialsAtom)
			const accepted = Option.getOrUndefined(yield* host.acceptSignIn)
			if (Predicate.isUndefined(accepted)) return false
			return yield* Effect.uninterruptible(
				Effect.gen(function* () {
					if (expected !== registry.get(state.credentialsAtom) || registry.get(state.changingAtom)) return false
					startChange()
					return yield* Effect.ensuring(
						state.commits.withPermit(
							Effect.gen(function* () {
								yield* retireForSignIn
								yield* accepted
								yield* state.clearSignOut
								registry.set(state.sealedAtom, false)
								return true
							})
						),
						Effect.sync(finishChange)
					)
				})
			)
		}),
		blocked: state.blockedAtom,
		// Only an iPhone can check a stored credential locally. A page must wait for its HttpOnly cookie to be checked or for an outage.
		canReopen: Atom.readable(get => {
			const account = get(accountAtom)
			return (
				!get(state.blockedAtom) &&
				!Option.exists(AsyncResult.error(account), isDenied) &&
				(!host.leavesForSignIn || !get(state.reachableAtom) || AsyncResult.isSuccess(account))
			)
		}),
		check,
		commit: state.commit,
		credentials: state.credentialsAtom,
		outcome: state.outcomeAtom,
		reachable: state.reachableAtom,
		// Their access changed while something of `expected` was open: what is shown and saved goes first, then whoever this device still lets in is let in anew. A sign-in or sign-out under way does the same by itself.
		readmit: (expected: number) =>
			Effect.uninterruptible(
				Effect.gen(function* () {
					if (!state.isCurrent(expected)) return
					state.verify()
					MutableRef.set(readmitted, Option.some(registry.get(state.credentialsAtom)))
					yield* state.commits.withPermit(state.clearCopy)
					check()
				})
			),
		recheck: () => {
			if (!Option.contains(MutableRef.get(state.checking), registry.get(state.credentialsAtom))) check()
		},
		refuseSnapshot: (expected: number) =>
			Effect.suspend(() => {
				if (registry.get(state.credentialsAtom) !== expected || Option.isNone(state.snapshots)) return Effect.void
				MutableRef.set(state.copyAllowed, false)
				// The sign-in did not change, so a save would still pass for this person's. It has no owner until the server names them again, not by an answer already waiting its turn.
				const disown = Effect.sync(() => MutableRef.set(state.confirmed, Option.none()))
				return Effect.ignore(state.commit(expected, Effect.andThen(disown, state.clearCopy)), {
					log: 'Warn',
					message: 'The credential epoch changed during refusal'
				})
			}),
		requestSignIn,
		returned: () => {
			if (registry.get(state.changingAtom)) return
			state.verify()
			check()
		},
		savedSession: state.savedSessionAtom,
		signInRequested: signInRequestedAtom,
		signOut: Effect.uninterruptible(
			Effect.gen(function* () {
				if (registry.get(state.changingAtom)) return yield* unavailable
				registry.set(state.signingOutAtom, true)
				registry.set(state.outcomeAtom, Option.none())
				startChange()
				return yield* Effect.ensuring(
					state.commits.withPermit(
						Effect.gen(function* () {
							yield* state.rememberSignOut(SignOutOutcome.ending, {sealed: true})
							const copyProblem = yield* state.clearCopy
							const ended = yield* host.endSession
							const sealed =
								ended.local === 'unconfirmed' || (Option.isSome(state.localSignOut) && ended.local === 'sealed')
							const result = Option.match(copyProblem, {
								onNone: () => ended,
								onSome: problem => SignOutOutcome.make(Struct.assign(ended, {cleanup: Option.some(problem)}))
							})
							const outcome = Option.match(yield* state.rememberSignOut(result, {sealed}), {
								onNone: () => result,
								onSome: cleanup =>
									SignOutOutcome.make(
										Struct.assign(result, {cleanup: Option.orElse(result.cleanup, () => Option.some(cleanup))})
									)
							})
							Atom.batch(() => {
								registry.set(state.sealedAtom, sealed)
								registry.set(state.outcomeAtom, Option.some(outcome))
								if (Option.isSome(state.localSignOut)) {
									MutableRef.set(state.locallySignedOut, Option.some(true))
									registry.set(state.currentAtom, signedOut)
								}
							})
							return outcome
						})
					),
					Effect.sync(() => {
						registry.set(state.signingOutAtom, false)
						finishChange()
					})
				)
			})
		),
		signingOut: state.signingOutAtom,
		snapshot: state.snapshot
	}
}
