import type {Schema} from 'effect'
import {Cause, Clock, Effect, MutableRef, Option, Result, Schedule, pipe} from 'effect'

import {HttpClient, HttpClientResponse} from 'effect/http'
import type {Headers} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {accountState} from '#client/account-state.ts'
import {isOutOfReach} from '#client/live-stream.ts'
import {ENDING} from '#client/sign-out.ts'
import type {SignOutOutcome} from '#client/sign-out.ts'
import type {SnapshotHost} from '#client/snapshot.ts'
import {AuthError, isDenied, needsSignIn, outageUnlessRefused} from '#shared/auth.ts'
import {ACCOUNT_PATH, Account} from '#shared/schema.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

// Both clients distinguish a refusal from an outage, which must keep retrying.
export function readAccount(origin: string, headers?: Headers.Input) {
	return HttpClient.get(`${origin}${ACCOUNT_PATH}`, {headers}).pipe(
		Effect.flatMap(
			Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
				if (response.status === 401) {
					return yield* AuthError.make({cause: Option.none(), error: Option.none(), message: 'Sign in first'})
				}
				if (response.status === 403) {
					return yield* AuthError.make({
						cause: Option.none(),
						error: Option.some('access_denied'),
						message: 'This account is refused'
					})
				}
				return yield* pipe(
					response,
					HttpClientResponse.filterStatusOk,
					Effect.flatMap(HttpClientResponse.schemaBodyJson(Account))
				)
			})
		),
		outageUnlessRefused('The server could not be reached')
	)
}

export type AccountHost<R = never> = {
	readonly acceptSignIn: Effect.Effect<Option.Option<Effect.Effect<void, AuthError>>, AuthError>
	readonly endSession: Effect.Effect<SignOutOutcome, never, R>
	readonly hasSession?: Effect.Effect<boolean, AuthError>
	readonly leavesForSignIn?: true
	readonly offline?: {
		readonly clear: Effect.Effect<void>
		readonly read: Effect.Effect<Option.Option<Account>>
		readonly save: (account: Account) => Effect.Effect<void>
		readonly wipe: Effect.Effect<Option.Option<string>>
	}
	readonly read: Effect.Effect<Account, AuthError, R>
	readonly recordFirstValue?: (value: FirstValue) => Effect.Effect<void>
	readonly snapshot?: SnapshotHost
}

const unavailable = AuthError.make({
	cause: Option.none(),
	error: Option.some('temporarily_unavailable'),
	message: 'Account change in progress'
})
const signedOut = AsyncResult.failure<Account, AuthError>(
	Cause.fail(AuthError.make({cause: Option.none(), error: Option.none(), message: 'Sign in first'}))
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
		const clear = registry.get(state.offlineAllowedAtom)
		const clearSnapshot = Option.isSome(state.snapshots)
		if (Option.isSome(kept) || (clearSnapshot && MutableRef.get(state.copyAllowed))) state.verify()
		const expected = registry.get(state.credentialsAtom)
		if (clear) yield* host.offline?.clear ?? Effect.void
		if (clearSnapshot) yield* state.clearCopy
		const outcome = Option.getOrUndefined(registry.get(state.outcomeAtom))
		if (needsSignIn(error) && registry.get(state.sealedAtom) && outcome !== undefined) {
			yield* state.rememberSignOut(outcome, {sealed: false})
		}
		if (!state.isCurrent(expected)) return
		Atom.batch(() => {
			registry.set(state.offlineAllowedAtom, false)
			registry.set(state.savedSessionAtom, options.saved)
			registry.set(state.verifyingAtom, false)
			if (needsSignIn(error)) registry.set(state.sealedAtom, false)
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
		if (replaces) yield* host.offline?.clear ?? Effect.void
		if (replaces || differentCopy) yield* state.clearCopy
		yield* state.clearSignOut
		if (!state.isCurrent(expected)) return
		yield* host.offline?.save(answer) ?? Effect.void
		if (!state.isCurrent(expected)) return
		Atom.batch(() => {
			MutableRef.set(state.confirmed, Option.some(answer))
			if (Option.isSome(state.snapshots)) MutableRef.set(state.copiedFrom, Option.some(answer.id))
			registry.set(state.currentAtom, AsyncResult.success(answer))
			registry.set(state.offlineAllowedAtom, true)
			registry.set(state.savedSessionAtom, false)
			registry.set(state.sealedAtom, false)
			registry.set(state.verifyingAtom, false)
		})
		if (!Option.contains(MutableRef.get(state.measured), expected)) {
			MutableRef.set(state.measured, Option.some(expected))
			yield* (host.recordFirstValue ?? (yield* FirstValueSink))(timing)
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
		if (expected !== 0 || Option.isSome(MutableRef.get(state.locallySignedOut)) || store === undefined) return
		const marker = yield* Effect.map(store.read, Option.getOrUndefined)
		if (!state.isCurrent(expected)) return
		MutableRef.set(state.locallySignedOut, Option.some(marker !== undefined))
		if (marker === undefined) return
		Atom.batch(() => {
			registry.set(state.outcomeAtom, Option.some(marker.outcome))
			registry.set(state.sealedAtom, marker.sealed)
			registry.set(state.currentAtom, signedOut)
		})
	})

	const checkAccount = Effect.fnUntraced(function* (expected: number) {
		yield* restoreSignOut(expected)
		const start = yield* Clock.currentTimeNanos
		const answer = yield* Effect.result(host.read)
		const end = yield* Clock.currentTimeNanos
		if (state.isCurrent(expected)) {
			registry.set(state.reachableAtom, !(Result.isFailure(answer) && isOutOfReach(answer.failure)))
		}
		const saved = yield* Result.isFailure(answer) && isDenied(answer.failure) && !needsSignIn(answer.failure)
			? state.refusedSession
			: Effect.succeed(false)
		yield* state.commits.withPermit(
			Effect.uninterruptible(settle(expected, answer, {saved}, {end, method: Option.some('account.read'), start}))
		)
		return (
			Option.isSome(state.snapshots) &&
			state.isCurrent(expected) &&
			Result.isFailure(answer) &&
			!isDenied(answer.failure)
		)
	})

	const checkAtom = Atom.keepAlive(
		Atom.make(
			Effect.suspend(() => {
				if (registry.get(state.changingAtom)) return Effect.void
				const expected = registry.get(state.credentialsAtom)
				MutableRef.set(state.checking, Option.some(expected))
				return checkAccount(expected).pipe(
					Effect.repeat($ => Schedule.while($(Schedule.spaced('2 seconds')), step => step.input)),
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
		const copyProblem = yield* state.clearCopy
		const legacyProblem = yield* host.offline?.wipe ?? Effect.succeedNone
		if (Option.isSome(copyProblem) || Option.isSome(legacyProblem)) {
			return yield* AuthError.make({
				cause: Option.none(),
				error: Option.some('temporarily_unavailable'),
				message: 'Could not clear offline data before signing in.'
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
									error: Option.some('temporarily_unavailable'),
									message: 'Could not clear offline data before signing in.'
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
			if (host.leavesForSignIn === true) return yield* leaveForSignIn
			const expected = registry.get(state.credentialsAtom)
			const accepted = Option.getOrUndefined(yield* host.acceptSignIn)
			if (accepted === undefined) return false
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
		check,
		commit: state.commit,
		credentials: state.credentialsAtom,
		outcome: state.outcomeAtom,
		reachable: state.reachableAtom,
		recheck: () => {
			if (!Option.contains(MutableRef.get(state.checking), registry.get(state.credentialsAtom))) check()
		},
		refuseSnapshot: (expected: number) =>
			Effect.suspend(() => {
				if (registry.get(state.credentialsAtom) !== expected || Option.isNone(state.snapshots)) return Effect.void
				MutableRef.set(state.copyAllowed, false)
				return Effect.ignore(state.commit(expected, state.clearCopy), {
					log: 'Warn',
					message: 'The credential epoch changed during refusal'
				})
			}),
		returned: () => {
			if (registry.get(state.changingAtom)) return
			state.verify()
			check()
		},
		savedSession: state.savedSessionAtom,
		signOut: Effect.uninterruptible(
			Effect.gen(function* () {
				if (registry.get(state.changingAtom)) return yield* unavailable
				registry.set(state.signingOutAtom, true)
				registry.set(state.outcomeAtom, Option.none())
				startChange()
				return yield* Effect.ensuring(
					state.commits.withPermit(
						Effect.gen(function* () {
							yield* state.rememberSignOut(ENDING, {sealed: true})
							const copyProblem = yield* state.clearCopy
							const ended = yield* host.endSession
							const sealed =
								ended.local === 'unconfirmed' || (Option.isSome(state.localSignOut) && ended.local === 'sealed')
							const result = pipe(
								yield* host.offline?.wipe ?? Effect.succeedNone,
								Option.orElse(() => copyProblem),
								Option.match({onNone: () => ended, onSome: problem => ({...ended, cleanup: Option.some(problem)})})
							)
							const outcome = Option.match(yield* state.rememberSignOut(result, {sealed}), {
								onNone: () => result,
								onSome: cleanup => ({...result, cleanup: Option.orElse(result.cleanup, () => Option.some(cleanup))})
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
		snapshot: <A>(schema: Schema.Codec<A, unknown>) => {
			const codec = Option.map(state.snapshots, cache => cache.snapshot(schema))

			return {
				load: Effect.gen(function* () {
					const cache = Option.getOrUndefined(codec)
					if (registry.get(state.credentialsAtom) !== 0 || !MutableRef.get(state.copyAllowed) || cache === undefined) {
						return Option.none()
					}
					const found = yield* Effect.map(cache.load, Option.getOrUndefined)
					if (registry.get(state.credentialsAtom) !== 0 || !MutableRef.get(state.copyAllowed) || found === undefined) {
						return Option.none()
					}
					if (Option.exists(MutableRef.get(state.confirmed), owner => owner.id !== found.key.owner)) {
						yield* Effect.ignore(state.commit(0, state.clearCopy), {
							log: 'Warn',
							message: 'The credential epoch changed during reopen'
						})
						return Option.none()
					}
					MutableRef.set(state.copiedFrom, Option.some(found.key.owner))
					return Option.some({signOut: found.key.signOut, value: found.value})
				}),
				save: (expected: number, value: A) =>
					Effect.ignore(
						state.commit(
							expected,
							Effect.suspend(() => {
								const account = Option.getOrUndefined(MutableRef.get(state.confirmed))
								const cache = Option.getOrUndefined(codec)
								if (account === undefined || cache === undefined) return Effect.void
								return cache.save(account, value)
							})
						),
						{log: 'Warn', message: 'The offline copy could not be saved'}
					)
			}
		}
	}
}
