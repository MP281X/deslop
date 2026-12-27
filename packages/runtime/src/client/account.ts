import {
	Array,
	Cause,
	Clock,
	Effect,
	Equal,
	MutableRef,
	Option,
	Predicate,
	Result,
	Schedule,
	Semaphore,
	Stream,
	pipe
} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {Headers, HttpClientResponse} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {accountState} from '#client/account-state.ts'
import {isOutOfReach} from '#client/live-stream.ts'
import {trackOutage} from '#client/outage.ts'
import {outsideTailnet} from '#client/sign-out.ts'
import type {SnapshotHostOptions} from '#client/snapshot.ts'
import {AuthError, isDenied, isSignInAsked, outageUnlessRefused} from '#shared/auth.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {ACCOUNT_PATH, Account} from '#shared/schema.ts'
import type {FirstValue} from '#shared/telemetry.ts'

// Both clients distinguish a refusal from an outage, which must keep retrying.
export function readAccount(origin: string, headers: Headers.Input) {
	return pipe(
		fetchDecoded(
			HttpClientRequest.get(`${origin}${ACCOUNT_PATH}`, {headers}),
			Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
				if (response.status === 401) {
					return yield* AuthError.make({message: 'Sign in first', reason: 'SignIn'})
				}
				if (response.status === 403) {
					return yield* AuthError.make({message: 'This account is refused', reason: 'Refused'})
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
	readonly endSession: Effect.Effect<void, AuthError, R>
	readonly leavesForSignIn: boolean
	readonly read: Effect.Effect<Account, AuthError, R>
	readonly recordFirstValue: (value: FirstValue) => Effect.Effect<void>
	readonly snapshot: SnapshotHostOptions
}

export function accountLifecycle(host: AccountHost, registry: AtomRegistry.AtomRegistry, forgetReads: () => void) {
	const state = accountState(host, registry, forgetReads)

	const refuse = Effect.fnUntraced(function* (error: AuthError, kept: Option.Option<Account>) {
		const failed = AsyncResult.failure<Account, AuthError>(Cause.fail(error))
		const before = Option.filter(AsyncResult.error(registry.get(state.currentAtom)), isDenied)
		// Whoever is let in after a refusal starts anew, whatever outage came between.
		if (!isDenied(error)) {
			if (Option.isSome(before)) return
			registry.set(
				state.currentAtom,
				pipe(
					kept,
					Option.filter(() => !registry.get(state.blockedAtom)),
					Option.match({onNone: () => failed, onSome: AsyncResult.success})
				)
			)
			return
		}
		// Asked again while the sign-in screen waits, and told the same: only what a clear left goes, and a sign-in under way still counts.
		if (Option.exists(before, old => Equal.equals(old, error))) {
			if (!Option.contains(yield* Effect.option(state.kept), Option.none())) yield* state.clearLeft
			return
		}
		if (Option.isSome(kept) || MutableRef.get(state.copyAllowed)) state.verify()
		const expected = registry.get(state.credentialsAtom)
		yield* state.clearCopy
		if (!state.isCurrent(expected)) return
		Atom.batch(() => {
			registry.set(state.verifyingAtom, false)
			registry.set(state.currentAtom, failed)
		})
	})

	const approve = Effect.fnUntraced(function* (answer: Account, kept: Option.Option<Account>, timing: FirstValue) {
		const replaces = Option.exists(kept, old => old.id !== answer.id || old.signOut !== answer.signOut)
		const others = yield* Effect.option(state.holdsOthers(answer.id))
		const differentCopy = Option.contains(others, true)
		const admitted = Option.exists(AsyncResult.error(registry.get(state.currentAtom)), isDenied)
		if (replaces || admitted || differentCopy) state.verify()
		const expected = registry.get(state.credentialsAtom)
		const left = yield* replaces || differentCopy ? state.clearCopy : Effect.succeedNone
		if (!state.isCurrent(expected)) return
		Atom.batch(() => {
			MutableRef.set(state.confirmed, Option.some(answer))
			// A copy that could not be read or cleared is asked for its owner again.
			if (Option.isSome(others) && Option.isNone(left)) MutableRef.set(state.copiedFrom, Option.some(answer.id))
			registry.set(state.currentAtom, AsyncResult.success(answer))
			registry.set(state.verifyingAtom, false)
		})
		if (!Option.contains(MutableRef.get(state.measured), expected)) {
			MutableRef.set(state.measured, Option.some(expected))
			yield* host.recordFirstValue(timing)
		}
	})

	const misses = trackOutage()

	const settle = Effect.fnUntraced(function* (
		answer: Result.Result<Account, AuthError>,
		options: {readonly keptOutside: boolean},
		timing: FirstValue
	) {
		const error = Result.getFailure(answer)
		// Outside until an answer says otherwise: a request that got none tells nothing of it.
		const outside =
			options.keptOutside || (registry.get(state.outsideAtom) && Option.exists(error, Predicate.not(isDenied)))
		const out = outside || Option.exists(error, isOutOfReach)
		if (!out) misses.answered()
		const lasts = out && misses.missed(timing.start, timing.end)
		// Someone let in reads on, so a miss as the network comes back is no outage yet, nor the end of one. Nobody known has a saved copy to wait for.
		const known = AsyncResult.isSuccess(registry.get(state.currentAtom))
		Atom.batch(() => {
			registry.set(state.outsideAtom, outside)
			if (!out || !known || lasts || outside) registry.set(state.reachableAtom, !out)
		})

		const kept = AsyncResult.value(registry.get(state.currentAtom))
		yield* Result.match(answer, {
			onFailure: failure => refuse(failure, kept),
			onSuccess: account => approve(account, kept, timing)
		})
	})

	// Only its waits can be cut short, by a newer check: an answer that arrived is always settled, or a refusal would be lost with it.
	const checkAccount = Effect.fnUntraced(function* () {
		if (registry.get(state.changingAtom)) return false
		const expected = registry.get(state.credentialsAtom)
		MutableRef.set(state.checking, Option.some(expected))
		const start = yield* Clock.currentTimeNanos
		const heard = yield* Effect.result(Effect.interruptible(host.read))
		const end = yield* Clock.currentTimeNanos
		return yield* state.commits.withPermit(
			Effect.gen(function* () {
				const kept = Result.isFailure(heard) && isSignInAsked(heard.failure) && (yield* state.keeps)
				if (!state.isCurrent(expected)) return false
				const answer = kept ? Result.fail(outsideTailnet) : heard
				const denied = Result.isFailure(answer) && isDenied(answer.failure)
				yield* settle(
					answer,
					{keptOutside: kept},
					{
						call: Option.none(),
						end,
						kept: Option.none(),
						method: Option.some('account.read'),
						name: 'Read.firstValue',
						start
					}
				)
				// The tailnet may come back and let an iPhone in by itself, so its sign-in screen goes on asking.
				if (denied) return !host.leavesForSignIn && isSignInAsked(answer.failure)
				return state.isCurrent(expected) && Result.isFailure(answer)
			})
		)
	}, Effect.uninterruptible)

	// One at a time: a newer check asks only once an answer that arrived before it is settled, so the newest answer is always the last word.
	const turns = Semaphore.makeUnsafe(1)
	const checkAtom = Atom.keepAlive(
		Atom.make(
			turns.withPermit(
				checkAccount().pipe(
					Effect.repeat($ => Schedule.while($(Schedule.spaced('2 seconds')), step => step.input)),
					Effect.ensuring(Effect.sync(() => MutableRef.set(state.checking, Option.none())))
				)
			)
		)
	)

	function check() {
		if (!registry.get(state.changingAtom)) registry.refresh(checkAtom)
	}

	function recheck() {
		if (!Option.contains(MutableRef.get(state.checking), registry.get(state.credentialsAtom))) check()
	}

	// A refusal as this device takes it: one that leaves it what it saved is an outage. The account, asked too, says how all reads stand.
	const taken = Effect.fnUntraced(function* (error: AuthError) {
		if (!(yield* state.commits.withPermit(state.keeps))) return yield* error
		recheck()
		return yield* outsideTailnet
	})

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

	const leaveForSignIn = Effect.gen(function* () {
		startChange()
		return yield* Effect.ensuring(
			Effect.gen(function* () {
				if (Option.isSome(yield* state.commits.withPermit(Effect.uninterruptible(state.clearCopy)))) {
					return yield* AuthError.make({
						message: 'Could not clear offline data before signing in.',
						reason: 'Unavailable'
					})
				}
				return yield* Effect.as(host.acceptSignIn, false)
			}),
			Effect.sync(finishChange)
		)
	})

	// Their access changed while something of `expected` was open: what is shown and saved goes first, then whoever this device still lets in is let in anew. A sign-in under way does the same by itself.
	const readmit = Effect.fnUntraced(function* (expected: number) {
		if (!state.isCurrent(expected)) return
		state.verify()
		yield* state.commits.withPermit(state.clearCopy)
		check()
	}, Effect.uninterruptible)

	return {
		account: accountAtom,
		authenticate: Effect.gen(function* () {
			if (registry.get(state.changingAtom)) return false
			if (host.leavesForSignIn) return yield* leaveForSignIn
			const asked = MutableRef.get(state.clears)
			const accepted = Option.getOrUndefined(yield* host.acceptSignIn)
			if (Predicate.isUndefined(accepted)) return false
			// The copy waits for the answer, which clears it for anyone but its owner: it may hold what was never sent.
			return yield* state.commits.withPermit(
				Effect.uninterruptible(
					Effect.gen(function* () {
						// Signed out or refused meanwhile, it counts no more; let in by the tailnet, it does.
						if (registry.get(state.changingAtom) || MutableRef.get(state.clears) !== asked) return false
						yield* accepted
						startChange()
						finishChange()
						return true
					})
				)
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
		outside: state.outsideAtom,
		reachable: state.reachableAtom,
		readmit,
		recheck,
		refuseSnapshot: (expected: number) =>
			Effect.suspend(() => {
				if (registry.get(state.credentialsAtom) !== expected) return Effect.void
				MutableRef.set(state.copyAllowed, false)
				// The sign-in did not change, so a save would still pass for this person's. It has no owner until the server names them again, not by an answer already waiting its turn.
				const disown = Effect.sync(() => MutableRef.set(state.confirmed, Option.none()))
				return Effect.ignore(state.commit(expected, Effect.andThen(disown, state.clearCopy)), {
					log: 'Warn',
					message: 'The credential epoch changed during refusal'
				})
			}),
		// What is shown and saved goes first, whatever Gateway answers: only it knows whether the session ended, so it is asked anew.
		signOut: Effect.uninterruptible(
			Effect.suspend(() => {
				if (registry.get(state.changingAtom)) return Effect.void
				startChange()
				return Effect.ensuring(
					Effect.gen(function* () {
						const problems = Array.getSomes(
							yield* Effect.all(
								[
									state.commits.withPermit(state.clearCopy),
									host.endSession.pipe(
										Effect.tapError(error => Effect.logWarning('Could not end the session', error)),
										Effect.match({onFailure: error => Option.some(error.message), onSuccess: Option.none})
									)
								],
								{concurrency: 1}
							)
						)
						if (Array.isArrayEmpty(problems)) return
						return yield* AuthError.make({message: Array.join(problems, ' '), reason: 'Unavailable'})
					}),
					Effect.sync(finishChange)
				)
			})
		),
		snapshot: state.snapshot,
		taken,
		// A read refused only for want of the tailnet waits, as in an outage.
		waited: <A, E, R>(source: Stream.Stream<A, E, R>) =>
			Stream.catchIf(source, isSignInAsked, error => Stream.fromEffect(taken(error)))
	}
}
