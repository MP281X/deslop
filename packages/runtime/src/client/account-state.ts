import {Effect, Function, MutableRef, Option, Semaphore, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import type {AccountHost} from '#client/account.ts'
import {LocalSignOut} from '#client/sign-out.ts'
import type {SignOutOutcome} from '#client/sign-out.ts'
import {deviceSnapshots} from '#client/snapshot.ts'
import {AuthError} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

type AccountResult = AsyncResult.AsyncResult<Account, AuthError>

const notCurrent = AuthError.make({
	cause: Option.none(),
	error: Option.some('access_denied'),
	message: 'The account changed; try again'
})

export function accountState(host: AccountHost, registry: AtomRegistry.AtomRegistry, forgetReads: () => void) {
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

	return {
		advance,
		blockedAtom,
		changingAtom,
		checking,
		clearCopy,
		clearSignOut,
		// A read does not hold the permit while waiting on the network. A write which already started must finish before the wipe.
		commit: <A, E, R>(expected: number, write: Effect.Effect<A, E, R>) =>
			commits.withPermit(
				Effect.uninterruptible(
					Effect.suspend<A, E | AuthError, R>(() => {
						if (expected !== registry.get(credentialsAtom) || registry.get(blockedAtom)) return Effect.fail(notCurrent)
						return write
					})
				)
			),
		commits,
		confirmed,
		copiedFrom,
		copyAllowed,
		credentialsAtom,
		currentAtom,
		forgetSignOut,
		isCurrent: (expected: number) => registry.get(credentialsAtom) === expected && !registry.get(changingAtom),
		keptAccount,
		localSignOut,
		locallySignedOut,
		measured,
		offlineAllowedAtom,
		outcomeAtom,
		reachableAtom,
		refusedSession,
		rememberSignOut: (outcome: SignOutOutcome, options: {readonly sealed: boolean}) =>
			Option.match(localSignOut, {
				onNone: () => Effect.succeedNone,
				onSome: store =>
					Effect.match(store.write({outcome, sealed: options.sealed}), {
						onFailure: () => Option.some('Could not remember sign-out on this device.'),
						onSuccess: Option.none
					})
			}),
		savedSessionAtom,
		sealedAtom,
		signingOutAtom,
		snapshots,
		verify: () => {
			Atom.batch(() => {
				registry.set(verifyingAtom, true)
				advance()
			})
		},
		verifyingAtom
	}
}
