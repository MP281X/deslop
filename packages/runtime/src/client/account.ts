import {
	Array,
	Cause,
	Clock,
	Effect,
	Function,
	MutableRef,
	Option,
	Result,
	Schedule,
	Schema,
	Semaphore,
	pipe
} from 'effect'

import {HttpClient, HttpClientResponse} from 'effect/http'
import type {Headers} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {isOutOfReach} from '#client/live-stream.ts'
import {deviceSnapshots} from '#client/snapshot.ts'
import type {SnapshotHost} from '#client/snapshot.ts'
import {AuthError, isDenied, needsSignIn, outageUnlessRefused} from '#shared/auth.ts'
import {ACCOUNT_PATH, Account} from '#shared/schema.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

const ENDING = {local: 'unconfirmed', remote: 'unconfirmed'} satisfies SignOutOutcome

// Both clients distinguish a refusal from an outage, which must keep retrying.
export function readAccount(origin: string, headers?: Headers.Input) {
	return HttpClient.get(`${origin}${ACCOUNT_PATH}`, {headers}).pipe(
		Effect.flatMap(
			Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
				if (response.status === 401) return yield* AuthError.make({message: 'Sign in first'})
				if (response.status === 403) {
					return yield* AuthError.make({error: 'access_denied', message: 'This account is refused'})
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

// Ending the credentials this host uses, ending the shared session at Auth, and erasing offline data are separate facts.
export type SignOutOutcome = typeof SignOutOutcome.Type
const SignOutOutcome = Schema.Struct({
	cleanup: Schema.optionalKey(Schema.String),
	local: Schema.Literals(['ended', 'sealed', 'unconfirmed']),
	remote: Schema.Literals(['confirmed', 'not_needed', 'unconfirmed'])
})

type LocalSignOut = typeof LocalSignOut.Type
const LocalSignOut = Schema.Struct({outcome: SignOutOutcome, sealed: Schema.Boolean})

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

type AccountResult = AsyncResult.AsyncResult<Account, AuthError>

export function signOutPresentation(
	account: AsyncResult.AsyncResult<Account, AuthError>,
	outcome: Option.Option<SignOutOutcome>
) {
	const text = Option.getOrUndefined(Option.map(outcome, signOutProblem))
	if (AsyncResult.isSuccess(account)) return {problem: text, signOutGate: undefined}
	return {problem: undefined, signOutGate: text}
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

const notCurrent = AuthError.make({error: 'access_denied', message: 'The account changed; try again'})
const unavailable = AuthError.make({error: 'temporarily_unavailable', message: 'Account change in progress'})
const signedOut = AsyncResult.failure<Account, AuthError>(Cause.fail(AuthError.make({message: 'Sign in first'})))

export function accountLifecycle(host: AccountHost, registry: AtomRegistry.AtomRegistry, forgetReads: () => void) {
	const credentialsAtom = Atom.keepAlive(Atom.make(0))
	const currentAtom = Atom.keepAlive(Atom.make<AccountResult>(AsyncResult.initial(true)))
	const signingOutAtom = Atom.keepAlive(Atom.make(false))
	const outcomeAtom = Atom.keepAlive(Atom.make(Option.none<SignOutOutcome>()))
	const savedSessionAtom = Atom.keepAlive(Atom.make(false))
	// A browser may still carry an HttpOnly cookie. Do not send private calls while its removal is uncertain.
	const sealedAtom = Atom.keepAlive(Atom.make(false))
	const verifyingAtom = Atom.keepAlive(Atom.make(false))
	const changingAtom = Atom.keepAlive(Atom.make(false))
	// Whether the latest attempt to reach the origin got an answer, of whatever kind: only a request that never connected or never heard back is out of reach.
	const reachableAtom = Atom.keepAlive(Atom.make(true))
	const blockedAtom = Atom.readable(get => get(changingAtom) || get(sealedAtom) || get(verifyingAtom))
	const commits = Semaphore.makeUnsafe(1)
	const snapshots = Option.map(Option.fromUndefinedOr(host.snapshot), deviceSnapshots)
	const localSignOut = Option.map(snapshots, cache => cache.signOut(LocalSignOut))
	const locallySignedOut = MutableRef.make(Option.none<boolean>())
	const confirmed = MutableRef.make(Option.none<Account>())
	const copiedFrom = MutableRef.make(Option.none<Account['id']>())
	const copyAllowed = MutableRef.make(true)
	const clearCopy = pipe(
		snapshots,
		Option.match({onNone: () => Effect.succeed(true), onSome: cache => cache.clear}),
		Effect.map(cleared => {
			MutableRef.set(copiedFrom, Option.none())
			return Option.liftPredicate('Could not clear offline data on this device.', () => !cleared)
		})
	)
	const offlineAllowedAtom = Atom.keepAlive(Atom.make(true))
	const checking = MutableRef.make(Option.none<number>())
	const measured = MutableRef.make(Option.none<number>())
	function advance() {
		MutableRef.set(confirmed, Option.none())
		MutableRef.set(copyAllowed, false)
		Atom.batch(() => {
			registry.set(offlineAllowedAtom, false)
			registry.set(currentAtom, AsyncResult.initial(true))
			registry.set(savedSessionAtom, false)
			registry.update(credentialsAtom, version => version + 1)
			forgetReads()
		})
	}

	// A read does not hold the permit while waiting on the network. A write which already started must finish before the wipe.
	function commit<A, E, R>(expected: number, write: Effect.Effect<A, E, R>) {
		return commits.withPermit(
			Effect.uninterruptible(
				Effect.suspend<A, E | AuthError, R>(() => {
					if (expected !== registry.get(credentialsAtom) || registry.get(blockedAtom)) return Effect.fail(notCurrent)
					return write
				})
			)
		)
	}

	function rememberSignOut(outcome: SignOutOutcome, options: {readonly sealed: boolean}) {
		return Option.match(localSignOut, {
			onNone: () => Effect.succeedNone,
			onSome: store =>
				Effect.match(store.write({outcome, sealed: options.sealed}), {
					onFailure: () => Option.some('Could not remember sign-out on this device.'),
					onSuccess: Option.none
				})
		})
	}

	const forgetSignOut = pipe(
		localSignOut,
		Option.match({onNone: () => Effect.void, onSome: store => store.remove}),
		Effect.tap(() => Effect.sync(() => MutableRef.set(locallySignedOut, Option.some(false))))
	)
	const clearSignOut = Effect.ignore(forgetSignOut, {log: 'Warn', message: 'Could not clear the local sign-out'})

	const keptAccount = Effect.suspend(() => {
		const previous = AsyncResult.value(registry.get(currentAtom))
		if (Option.isSome(previous) || !registry.get(offlineAllowedAtom)) return Effect.succeed(previous)
		return host.offline?.read ?? Effect.succeedNone
	})

	const refusedSession = Effect.map(
		Effect.option(host.hasSession ?? Effect.succeed(false)),
		Option.getOrElse(Function.constFalse)
	)

	function isCurrent(expected: number) {
		return registry.get(credentialsAtom) === expected && !registry.get(changingAtom)
	}

	function verify() {
		Atom.batch(() => {
			registry.set(verifyingAtom, true)
			advance()
		})
	}

	const refuse = Effect.fnUntraced(function* (
		error: AuthError,
		kept: Option.Option<Account>,
		options: {readonly saved: boolean}
	) {
		const failed = AsyncResult.failure<Account, AuthError>(Cause.fail(error))
		if (!isDenied(error)) {
			if (Option.contains(MutableRef.get(locallySignedOut), true)) {
				registry.set(currentAtom, signedOut)
				return
			}
			registry.set(
				currentAtom,
				registry.get(blockedAtom) ? failed : Option.match(kept, {onNone: () => failed, onSome: AsyncResult.success})
			)
			return
		}
		const clear = registry.get(offlineAllowedAtom)
		const clearSnapshot = Option.isSome(snapshots)
		if (Option.isSome(kept) || (clearSnapshot && MutableRef.get(copyAllowed))) verify()
		const expected = registry.get(credentialsAtom)
		if (clear) yield* host.offline?.clear ?? Effect.void
		if (clearSnapshot) yield* clearCopy
		const outcome = Option.getOrUndefined(registry.get(outcomeAtom))
		if (needsSignIn(error) && registry.get(sealedAtom) && outcome !== undefined) {
			yield* rememberSignOut(outcome, {sealed: false})
		}
		if (!isCurrent(expected)) return
		Atom.batch(() => {
			registry.set(offlineAllowedAtom, false)
			registry.set(savedSessionAtom, options.saved)
			registry.set(verifyingAtom, false)
			if (needsSignIn(error)) registry.set(sealedAtom, false)
			registry.set(currentAtom, failed)
		})
	})

	const approve = Effect.fnUntraced(function* (answer: Account, kept: Option.Option<Account>, timing: FirstValue) {
		if (registry.get(sealedAtom) && answer.signOut) return
		const replaces = Option.exists(
			kept,
			old => old.id !== answer.id || old.admin !== answer.admin || old.signOut !== answer.signOut
		)
		const differentCopy = Option.exists(MutableRef.get(copiedFrom), owner => owner !== answer.id)
		const admitted = Option.exists(AsyncResult.error(registry.get(currentAtom)), isDenied)
		if (replaces || admitted || differentCopy) verify()
		const expected = registry.get(credentialsAtom)
		if (replaces) yield* host.offline?.clear ?? Effect.void
		if (replaces || differentCopy) yield* clearCopy
		yield* clearSignOut
		if (!isCurrent(expected)) return
		yield* host.offline?.save(answer) ?? Effect.void
		if (!isCurrent(expected)) return
		Atom.batch(() => {
			MutableRef.set(confirmed, Option.some(answer))
			if (Option.isSome(snapshots)) MutableRef.set(copiedFrom, Option.some(answer.id))
			registry.set(currentAtom, AsyncResult.success(answer))
			registry.set(offlineAllowedAtom, true)
			registry.set(savedSessionAtom, false)
			registry.set(sealedAtom, false)
			registry.set(verifyingAtom, false)
		})
		if (!Option.contains(MutableRef.get(measured), expected)) {
			MutableRef.set(measured, Option.some(expected))
			yield* (host.recordFirstValue ?? (yield* FirstValueSink))(timing)
		}
	})

	const settle = Effect.fnUntraced(function* (
		expected: number,
		answer: Result.Result<Account, AuthError>,
		saved: boolean,
		timing: FirstValue
	) {
		if (!isCurrent(expected)) return
		const kept = yield* keptAccount
		if (!isCurrent(expected)) return
		yield* Result.match(answer, {
			onFailure: error => refuse(error, kept, {saved}),
			onSuccess: account => approve(account, kept, timing)
		})
	})

	const restoreSignOut = Effect.fnUntraced(function* (expected: number) {
		const store = Option.getOrUndefined(localSignOut)
		if (expected !== 0 || Option.isSome(MutableRef.get(locallySignedOut)) || store === undefined) return
		const marker = yield* Effect.map(store.read, Option.getOrUndefined)
		if (!isCurrent(expected)) return
		MutableRef.set(locallySignedOut, Option.some(marker !== undefined))
		if (marker === undefined) return
		Atom.batch(() => {
			registry.set(outcomeAtom, Option.some(marker.outcome))
			registry.set(sealedAtom, marker.sealed)
			registry.set(currentAtom, signedOut)
		})
	})

	const checkAccount = Effect.fnUntraced(function* (expected: number) {
		yield* restoreSignOut(expected)
		const start = yield* Clock.currentTimeNanos
		const answer = yield* Effect.result(host.read)
		const end = yield* Clock.currentTimeNanos
		if (isCurrent(expected)) registry.set(reachableAtom, !(Result.isFailure(answer) && isOutOfReach(answer.failure)))
		const saved = yield* Result.isFailure(answer) && isDenied(answer.failure) && !needsSignIn(answer.failure)
			? refusedSession
			: Effect.succeed(false)
		yield* commits.withPermit(
			Effect.uninterruptible(settle(expected, answer, saved, {end, method: Option.some('account.read'), start}))
		)
		return Option.isSome(snapshots) && isCurrent(expected) && Result.isFailure(answer) && !isDenied(answer.failure)
	})

	const checkAtom = Atom.keepAlive(
		Atom.make(
			Effect.suspend(() => {
				if (registry.get(changingAtom)) return Effect.void
				const expected = registry.get(credentialsAtom)
				MutableRef.set(checking, Option.some(expected))
				return checkAccount(expected).pipe(
					Effect.repeat($ => Schedule.while($(Schedule.spaced('2 seconds')), step => step.input)),
					Effect.ensuring(
						Effect.sync(() => {
							if (Option.contains(MutableRef.get(checking), expected)) MutableRef.set(checking, Option.none())
						})
					)
				)
			})
		)
	)

	function check() {
		if (!registry.get(changingAtom)) registry.refresh(checkAtom)
	}

	const accountAtom = Atom.readable(
		get => {
			get(checkAtom)
			return get(currentAtom)
		},
		() => check()
	)

	function startChange() {
		Atom.batch(() => {
			registry.set(changingAtom, true)
			registry.set(verifyingAtom, false)
			advance()
		})
	}

	function finishChange() {
		registry.set(changingAtom, false)
		check()
	}

	const retireForSignIn = Effect.gen(function* () {
		const copyProblem = yield* clearCopy
		const legacyProblem = yield* host.offline?.wipe ?? Effect.succeedNone
		if (Option.isSome(copyProblem) || Option.isSome(legacyProblem)) {
			return yield* AuthError.make({
				error: 'temporarily_unavailable',
				message: 'Could not clear offline data before signing in.'
			})
		}
	})

	const leaveForSignIn = Effect.gen(function* () {
		startChange()
		return yield* Effect.ensuring(
			Effect.gen(function* () {
				yield* commits.withPermit(
					Effect.uninterruptible(
						Effect.andThen(
							retireForSignIn,
							Effect.mapError(forgetSignOut, cause =>
								AuthError.make({
									cause,
									error: 'temporarily_unavailable',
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
			if (registry.get(changingAtom)) return false
			if (!registry.get(sealedAtom)) registry.set(outcomeAtom, Option.none())
			if (host.leavesForSignIn === true) return yield* leaveForSignIn
			const expected = registry.get(credentialsAtom)
			const accepted = Option.getOrUndefined(yield* host.acceptSignIn)
			if (accepted === undefined) return false
			return yield* Effect.uninterruptible(
				Effect.gen(function* () {
					if (expected !== registry.get(credentialsAtom) || registry.get(changingAtom)) return false
					startChange()
					return yield* Effect.ensuring(
						commits.withPermit(
							Effect.gen(function* () {
								yield* retireForSignIn
								yield* accepted
								yield* clearSignOut
								registry.set(sealedAtom, false)
								return true
							})
						),
						Effect.sync(finishChange)
					)
				})
			)
		}),
		blocked: blockedAtom,
		check,
		commit,
		credentials: credentialsAtom,
		outcome: outcomeAtom,
		reachable: reachableAtom,
		recheck: () => {
			if (!Option.contains(MutableRef.get(checking), registry.get(credentialsAtom))) check()
		},
		refuseSnapshot: (expected: number) =>
			Effect.suspend(() => {
				if (registry.get(credentialsAtom) !== expected || Option.isNone(snapshots)) return Effect.void
				MutableRef.set(copyAllowed, false)
				return Effect.ignore(commit(expected, clearCopy), {
					log: 'Warn',
					message: 'The credential epoch changed during refusal'
				})
			}),
		returned: () => {
			if (registry.get(changingAtom)) return
			verify()
			check()
		},
		savedSession: savedSessionAtom,
		signOut: Effect.uninterruptible(
			Effect.gen(function* () {
				if (registry.get(changingAtom)) return yield* unavailable
				registry.set(signingOutAtom, true)
				registry.set(outcomeAtom, Option.none())
				startChange()
				return yield* Effect.ensuring(
					commits.withPermit(
						Effect.gen(function* () {
							yield* rememberSignOut(ENDING, {sealed: true})
							const copyProblem = yield* clearCopy
							const ended = yield* host.endSession
							const sealed = ended.local === 'unconfirmed' || (Option.isSome(localSignOut) && ended.local === 'sealed')
							const result = pipe(
								yield* host.offline?.wipe ?? Effect.succeedNone,
								Option.orElse(() => copyProblem),
								Option.match({onNone: () => ended, onSome: problem => ({...ended, cleanup: problem})})
							)
							const outcome = Option.match(yield* rememberSignOut(result, {sealed}), {
								onNone: () => result,
								onSome: cleanup => ({...result, cleanup: result.cleanup ?? cleanup})
							})
							Atom.batch(() => {
								registry.set(sealedAtom, sealed)
								registry.set(outcomeAtom, Option.some(outcome))
								if (Option.isSome(localSignOut)) {
									MutableRef.set(locallySignedOut, Option.some(true))
									registry.set(currentAtom, signedOut)
								}
							})
							return outcome
						})
					),
					Effect.sync(() => {
						registry.set(signingOutAtom, false)
						finishChange()
					})
				)
			})
		),
		signingOut: signingOutAtom,
		snapshot: <A>(schema: Schema.Codec<A, unknown>) => {
			const codec = Option.map(snapshots, cache => cache.snapshot(schema))

			return {
				load: Effect.gen(function* () {
					const cache = Option.getOrUndefined(codec)
					if (registry.get(credentialsAtom) !== 0 || !MutableRef.get(copyAllowed) || cache === undefined) {
						return Option.none()
					}
					const found = yield* Effect.map(cache.load, Option.getOrUndefined)
					if (registry.get(credentialsAtom) !== 0 || !MutableRef.get(copyAllowed) || found === undefined) {
						return Option.none()
					}
					if (Option.exists(MutableRef.get(confirmed), owner => owner.id !== found.key.owner)) {
						yield* Effect.ignore(commit(0, clearCopy), {
							log: 'Warn',
							message: 'The credential epoch changed during reopen'
						})
						return Option.none()
					}
					MutableRef.set(copiedFrom, Option.some(found.key.owner))
					return Option.some({signOut: found.key.signOut, value: found.value})
				}),
				save: (expected: number, value: A) =>
					Effect.ignore(
						commit(
							expected,
							Effect.suspend(() => {
								const account = Option.getOrUndefined(MutableRef.get(confirmed))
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
