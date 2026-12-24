import {Number, Clock, Effect, Equal, Function, MutableRef, Option, Predicate, Semaphore, pipe} from 'effect'
import type {Schema} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import type {AccountHost} from '#client/account.ts'
import {LocalSignOut} from '#client/sign-out.ts'
import type {SignOutOutcome} from '#client/sign-out.ts'
import {deviceSnapshots} from '#client/snapshot.ts'
import {AuthError, AuthReason} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

type AccountResult = AsyncResult.AsyncResult<Account, AuthError>

const notCurrent = AuthError.make({
	message: 'The account changed; try again',
	reason: AuthReason.cases.Refused.make({})
})

export function accountState(host: AccountHost, registry: AtomRegistry.AtomRegistry, forgetReads: () => void) {
	const credentialsAtom = Atom.keepAlive(Atom.make(0))
	const currentAtom = pipe(
		Atom.make<AccountResult>(AsyncResult.initial(true)),
		Atom.withEquality<AccountResult>(
			(a, b) => a === b || (AsyncResult.isSuccess(a) && AsyncResult.isSuccess(b) && Equal.equals(a.value, b.value))
		),
		Atom.keepAlive
	)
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
	const snapshots = Option.map(host.snapshot, deviceSnapshots)
	const localSignOut = Option.map(snapshots, cache => cache.signOut(LocalSignOut))
	const locallySignedOut = MutableRef.make(Option.none<boolean>())
	const confirmed = MutableRef.make(Option.none<Account>())
	const copiedFrom = MutableRef.make(Option.none<Account['id']>())
	const copyAllowed = MutableRef.make(true)
	// The copy an iPhone reopened at launch and the storage epoch it was saved in, until the copy is cleared or the credentials move on.
	const reopened = MutableRef.make(Option.none<{readonly epoch: string; readonly owner: Account}>())
	// How often the copy was cleared: a save asked for before a clear holds what was cleared, whoever is confirmed by the time it gets its turn.
	const clears = MutableRef.make(0)
	const clearCopy = pipe(
		snapshots,
		Option.match({onNone: () => Effect.succeed(true), onSome: cache => cache.clear}),
		Effect.map(cleared => {
			MutableRef.increment(clears)
			MutableRef.set(copiedFrom, Option.none())
			MutableRef.set(reopened, Option.none())
			return Option.liftPredicate('Could not clear offline data on this device.', () => !cleared)
		})
	)
	// Who a save belongs to: the confirmed account, else the owner of the copy an iPhone reopened while no account has answered. Read under the permit that clears copies, so a cleared copy or another epoch never takes a late save.
	const writer = Effect.gen(function* () {
		const account = MutableRef.get(confirmed)
		const kept = Option.getOrUndefined(MutableRef.get(reopened))
		if (Option.isSome(account) || Predicate.isUndefined(kept) || Option.isNone(host.snapshot)) return account
		const epoch = yield* host.snapshot.value.storage.read('epoch')
		return MutableRef.get(copyAllowed) && Option.contains(epoch, kept.epoch) ? Option.some(kept.owner) : Option.none()
	})
	const checking = MutableRef.make(Option.none<number>())
	const measured = MutableRef.make(Option.none<number>())
	function advance() {
		MutableRef.set(confirmed, Option.none())
		MutableRef.set(copyAllowed, false)
		MutableRef.set(reopened, Option.none())
		Atom.batch(() => {
			// Emptied before the credentials move on, which opens them again: emptied after, a read in the middle of an answer would count as read.
			forgetReads()
			registry.set(currentAtom, AsyncResult.initial(true))
			registry.set(savedSessionAtom, false)
			registry.update(credentialsAtom, version => Number.increment(version))
		})
	}

	const forgetSignOut = pipe(
		localSignOut,
		Option.match({onNone: () => Effect.void, onSome: store => store.remove}),
		Effect.tap(() => Effect.sync(() => MutableRef.set(locallySignedOut, Option.some(false))))
	)
	const clearSignOut = Effect.ignore(forgetSignOut, {log: 'Warn', message: 'Could not clear the local sign-out'})

	const keptAccount = Effect.sync(() => AsyncResult.value(registry.get(currentAtom)))

	const refusedSession = host.hasSession.pipe(
		Option.getOrElse(() => Effect.succeed(false)),
		// A refusal waits for this, so a device store that never answers cannot hold it back.
		Effect.timeout('2 seconds'),
		Effect.option,
		Effect.map(Option.getOrElse(Function.constFalse))
	)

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
	return {
		advance,
		blockedAtom,
		changingAtom,
		checking,
		clearCopy,
		clearSignOut,
		commit,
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
		outcomeAtom,
		reachableAtom,
		refusedSession,
		rememberSignOut: (outcome: SignOutOutcome, options: {readonly sealed: boolean}) =>
			Option.match(localSignOut, {
				onNone: () => Effect.succeedNone,
				onSome: store =>
					Effect.match(store.write(LocalSignOut.make({outcome, sealed: options.sealed})), {
						onFailure: () => Option.some('Could not remember sign-out on this device.'),
						onSuccess: Option.none
					})
			}),
		savedSessionAtom,
		sealedAtom,
		signingOutAtom,
		// The device copy of a view, which only the account that saved it may reopen.
		snapshot: <A>(schema: Schema.Codec<A, unknown>, options: {readonly compact?: (value: A) => A} = {}) => {
			const codec = Option.map(snapshots, cache => cache.snapshot(schema, options))

			return {
				load: Effect.gen(function* () {
					const cache = Option.getOrUndefined(codec)
					if (registry.get(credentialsAtom) !== 0 || !MutableRef.get(copyAllowed) || Predicate.isUndefined(cache)) {
						return Option.none()
					}
					const start = yield* Clock.currentTimeNanos
					const found = yield* Effect.map(commits.withPermit(cache.load), Option.getOrUndefined)
					if (registry.get(credentialsAtom) !== 0 || !MutableRef.get(copyAllowed) || Predicate.isUndefined(found)) {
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
					// A page must wait for its account; only an iPhone goes on writing the copy it reopened.
					if (!host.leavesForSignIn) {
						// A copy names its owner by id alone, and that id and the sign-out are all a save writes back.
						const owner = Account.make({id: found.key.owner, name: found.key.owner, signOut: found.key.signOut})
						MutableRef.set(reopened, Option.some({epoch: found.key.epoch, owner}))
					}
					yield* (yield* FirstValueSink)({
						call: Option.none(),
						end: yield* Clock.currentTimeNanos,
						method: Option.some('snapshot.load'),
						name: 'Read.firstValue',
						start
					})
					return Option.some({savedAt: found.key.savedAt, signOut: found.key.signOut, value: found.value})
				}),
				// Answers whether the value is on disk now, so a caller asks again for one that is not.
				save(expected: number, value: A) {
					const asked = MutableRef.get(clears)
					return Effect.catch(
						commit(
							expected,
							Effect.gen(function* () {
								if (MutableRef.get(clears) !== asked) return false
								const account = Option.getOrUndefined(yield* writer)
								const cache = Option.getOrUndefined(codec)
								if (Predicate.isUndefined(account) || Predicate.isUndefined(cache)) return false
								return yield* cache.save(account, value)
							})
						),
						cause => Effect.as(Effect.logWarning('The offline copy could not be saved', cause), false)
					)
				}
			}
		},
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
