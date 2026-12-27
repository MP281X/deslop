import {Number, Clock, Effect, Equal, MutableRef, Option, Predicate, Semaphore, Struct, pipe} from 'effect'
import type {Schema} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import type {AccountHost} from '#client/account.ts'
import {deviceSnapshots} from '#client/snapshot.ts'
import {AuthError} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

type AccountResult = AsyncResult.AsyncResult<Account, AuthError>

const notCurrent = AuthError.make({message: 'The account changed; try again', reason: 'Refused'})

export function accountState(host: AccountHost, registry: AtomRegistry.AtomRegistry, forgetReads: () => void) {
	const credentialsAtom = Atom.keepAlive(Atom.make(0))
	const currentAtom = pipe(
		Atom.make<AccountResult>(AsyncResult.initial(true)),
		Atom.withEquality<AccountResult>(
			(a, b) => a === b || (AsyncResult.isSuccess(a) && AsyncResult.isSuccess(b) && Equal.equals(a.value, b.value))
		),
		Atom.keepAlive
	)
	const verifyingAtom = Atom.keepAlive(Atom.make(false))
	const changingAtom = Atom.keepAlive(Atom.make(false))
	// Whether the latest attempt to reach the origin got an answer, of whatever kind: only a request that never connected or never heard back is out of reach.
	const reachableAtom = Atom.keepAlive(Atom.make(true))
	// Whether Gateway refuses this iPhone only for want of the tailnet, so it shows what it holds and asks for nothing new.
	const outsideAtom = Atom.keepAlive(Atom.make(false))
	const blockedAtom = Atom.readable(get => get(changingAtom) || get(verifyingAtom))
	const commits = Semaphore.makeUnsafe(1)
	const snapshots = deviceSnapshots(host.snapshot)
	const confirmed = MutableRef.make(Option.none<Account>())
	const copiedFrom = MutableRef.make(Option.none<Account['id']>())
	const copyAllowed = MutableRef.make(true)
	// The copy an iPhone reopened at launch and the storage epoch it was saved in, until the copy is cleared or the credentials move on.
	const reopened = MutableRef.make(Option.none<{readonly epoch: string; readonly owner: Account}>())
	// How often the copy was cleared: a save asked for before a clear holds what was cleared, whoever is confirmed by the time it gets its turn.
	const clears = MutableRef.make(0)
	const clearCopy = Effect.map(snapshots.clear, cleared => {
		MutableRef.increment(clears)
		MutableRef.set(copiedFrom, Option.none())
		MutableRef.set(reopened, Option.none())
		return Option.liftPredicate('Could not clear offline data on this device.', () => !cleared)
	})
	// Who a save belongs to: the confirmed account, else the owner of the copy an iPhone reopened while no account has answered. Read under the permit that clears copies, so a cleared copy or another epoch never takes a late save.
	const writer = Effect.gen(function* () {
		const account = MutableRef.get(confirmed)
		const kept = Option.getOrUndefined(MutableRef.get(reopened))
		if (Option.isSome(account) || Predicate.isUndefined(kept)) return account
		const epoch = yield* host.snapshot.storage.read('epoch')
		return MutableRef.get(copyAllowed) && Option.contains(epoch, kept.epoch) ? Option.some(kept.owner) : Option.none()
	})
	// Whether what this device holds is not `id`'s, read from it where a launch could not or an answer came first.
	const holdsOthers = Effect.fnUntraced(function* (id: Account['id']) {
		const from = MutableRef.get(copiedFrom)
		if (Option.isSome(from)) return from.value !== id
		return Option.exists(yield* snapshots.kept, key => !Option.exists(key, found => found.owner === id))
	})
	// Whether a caller asked to sign in keeps what this device holds: an iPhone the tailnet let in without a session, refused each time it leaves it. A session refused has ended, and a browser may be shared. What cannot be read now, such as on a locked phone, is not lost.
	const keeps = Effect.gen(function* () {
		if (host.leavesForSignIn) return false
		const known = Option.orElse(MutableRef.get(confirmed), () =>
			Option.map(MutableRef.get(reopened), Struct.get('owner'))
		)
		if (Option.exists(known, Struct.get('signOut'))) return false
		// Nobody is known when the answer comes before the copy is read, or the copy cannot be read at all.
		if (Option.isNone(known) && !MutableRef.get(copyAllowed)) return false
		return Option.exists(Option.flatten(yield* snapshots.kept), key =>
			Option.match(known, {onNone: () => !key.signOut, onSome: account => key.owner === account.id})
		)
	}).pipe(
		Effect.tapError(error => Effect.logWarning('What this device saved could not be read', error)),
		Effect.catchTag('SnapshotError', () => Effect.succeed(true))
	)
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
			registry.set(outsideAtom, false)
			registry.update(credentialsAtom, version => Number.increment(version))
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
	return {
		advance,
		blockedAtom,
		changingAtom,
		checking,
		clearCopy,
		clearLeft: snapshots.clear,
		clears,
		commit,
		commits,
		confirmed,
		copiedFrom,
		copyAllowed,
		credentialsAtom,
		currentAtom,
		holdsOthers,
		isCurrent: (expected: number) => registry.get(credentialsAtom) === expected && !registry.get(changingAtom),
		keeps,
		kept: snapshots.kept,
		measured,
		outsideAtom,
		reachableAtom,
		// The device copy of a view, which only the account that saved it may reopen.
		snapshot: <A>(schema: Schema.Codec<A, unknown>) => {
			const cache = snapshots.snapshot(schema)

			return {
				load: Effect.gen(function* () {
					if (registry.get(credentialsAtom) !== 0 || !MutableRef.get(copyAllowed)) return Option.none()
					const start = yield* Clock.currentTimeNanos
					const reopen = Effect.gen(function* () {
						const kept = Option.getOrUndefined(Option.flatten(yield* Effect.option(cache.load)))
						if (registry.get(credentialsAtom) !== 0 || !MutableRef.get(copyAllowed) || Predicate.isUndefined(kept)) {
							return Option.none()
						}
						if (Option.exists(MutableRef.get(confirmed), owner => owner.id !== kept.key.owner)) {
							yield* clearCopy
							return Option.none()
						}
						MutableRef.set(copiedFrom, Option.some(kept.key.owner))
						// A page must wait for its account; only an iPhone goes on writing the copy it reopened.
						if (!host.leavesForSignIn) {
							// A copy names its owner by id alone, and that id and the sign-out are all a save writes back.
							const owner = Account.make({id: kept.key.owner, name: kept.key.owner, signOut: kept.key.signOut})
							MutableRef.set(reopened, Option.some({epoch: kept.key.epoch, owner}))
						}
						return Option.some(kept)
					})
					const found = Option.getOrUndefined(yield* commits.withPermit(Effect.uninterruptible(reopen)))
					if (Predicate.isUndefined(found)) return Option.none()
					yield* (yield* FirstValueSink)({
						call: Option.none(),
						end: yield* Clock.currentTimeNanos,
						kept: Option.none(),
						method: Option.some('snapshot.load'),
						name: 'Read.firstValue',
						start
					})
					return Option.some({owner: found.key.owner, savedAt: found.key.savedAt, value: found.value})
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
								if (Predicate.isUndefined(account)) return false
								// A launch that could not read the copy may have let someone else in over it.
								if ((yield* holdsOthers(account.id)) && Option.isSome(yield* clearCopy)) return false
								return yield* cache.save(account, value)
							})
						),
						cause => Effect.as(Effect.logWarning('The offline copy could not be saved', cause), false)
					)
				}
			}
		},
		verify: () => {
			Atom.batch(() => {
				registry.set(verifyingAtom, true)
				advance()
			})
		},
		verifyingAtom
	}
}
