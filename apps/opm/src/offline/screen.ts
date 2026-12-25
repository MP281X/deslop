import {DateTime, Effect, Equal, MutableRef, Option, Predicate, Semaphore, Struct, Array} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {savedRead} from '@deslop/runtime/client/snapshot'

import type {Manifest, ProgressPoint, ReadingSave} from '#chapters/contract.ts'
import {PageDevice, SavedChapters} from '#chapters/shared.ts'
import type {Catalogue} from '#chapters/shared.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

export const NOTHING_SAVED = SavedChapters.make({catalogue: Option.none(), manifests: [], progress: Option.none()})

export type RememberOptions = {
	readonly catalogue?: Catalogue
	readonly progress?: readonly ProgressPoint[]
	readonly revision?: Manifest
	readonly unsent?: readonly ReadingSave[]
}

export const chapterSnapshot = Effect.gen(function* () {
	const shell = yield* Shell
	const snapshot = shell.snapshot(SavedChapters)
	const copy = Option.getOrUndefined(yield* snapshot.load)
	const launched = yield* DateTime.now
	const remembered = MutableRef.make({
		generation: 0,
		// Whether the device's storage holds the value under the account let in, so one it could not take, or saved before the answer, is written again: whether that account can sign out decides if a refusal keeps it.
		kept: Predicate.isUndefined(copy),
		savedAt: Option.getOrElse(copy?.value.updatedAt ?? Option.none(), () => copy?.savedAt ?? launched),
		value: copy?.value ?? NOTHING_SAVED
	})
	const permit = Semaphore.makeUnsafe(1)
	const slowAtom = Atom.make(Effect.delay(Effect.void, '2 seconds'))
	const refusedAtom = Atom.keepAlive(Atom.make(Option.none<number>()))
	const deviceRegistry = yield* AtomRegistry.AtomRegistry
	// The launch copy stands in until the account is admitted, never for a denied or replaced one.
	const availableAtom = Atom.readable(get => {
		if (
			Predicate.isUndefined(copy) ||
			!get(shell.canReopen) ||
			Option.contains(get(refusedAtom), 0) ||
			get(shell.credentials) !== 0
		) {
			return undefined
		}
		return copy
	})
	// Whether the screen is the saved copy rather than an admitted account.
	const offlineAtom = Atom.readable(
		get => Predicate.isNotUndefined(get(availableAtom)) && !AsyncResult.isSuccess(get(shell.account))
	)

	return {
		// The same person's copy goes on under their new sign-in, unless something was read under it already.
		carry(generation: number) {
			MutableRef.update(remembered, found =>
				found.generation === generation ? found : {...found, generation, kept: false}
			)
		},
		// What this device holds for the credentials in use, which a new connection continues from.
		held() {
			const found = MutableRef.get(remembered)
			return found.generation === deviceRegistry.get(shell.credentials) ? found.value : NOTHING_SAVED
		},
		native: Option.isSome(yield* Effect.serviceOption(PageDevice)),
		offlineAtom,
		owner: Option.map(Option.fromUndefinedOr(copy), Struct.get('owner')),
		refusedAtom,
		remember(generation: number, options: RememberOptions) {
			return permit.withPermit(
				Effect.gen(function* () {
					function current() {
						return (
							deviceRegistry.get(shell.credentials) === generation &&
							!deviceRegistry.get(shell.blocked) &&
							!Option.contains(deviceRegistry.get(refusedAtom), generation) &&
							// Out of reach, the places read go into the copy this launch reopened.
							(AsyncResult.isSuccess(deviceRegistry.get(shell.account)) ||
								Predicate.isNotUndefined(deviceRegistry.get(availableAtom)))
						)
					}
					if (!current()) return
					const before = MutableRef.get(remembered)
					const same = before.generation === generation
					const base = same ? before.value : NOTHING_SAVED

					const revision = Option.fromUndefinedOr(options.revision)
					const value = SavedChapters.make({
						catalogue: Option.orElse(Option.fromUndefinedOr(options.catalogue), () => base.catalogue),
						manifests: Option.match(revision, {
							onNone: () => base.manifests,
							onSome: shown =>
								Array.take([shown, ...Array.filter(base.manifests, item => !Equal.equals(item.key, shown.key))], 24)
						}),
						progress: Option.orElse(Option.fromUndefinedOr(options.progress), () => base.progress),
						unsent: options.unsent ?? base.unsent,
						updatedAt: base.updatedAt
					})
					// A new sign-in's first live read is saved even when it is empty; having nothing unsent is not a copy.
					if (
						(same && !before.kept) ||
						!Equal.equals(value, base) ||
						(!same && Predicate.isUndefined(options.unsent))
					) {
						// The copy is as old as the server's last word, not as the last page read.
						const savedAt = yield* same && Predicate.isNotUndefined(options.unsent)
							? Effect.succeed(before.savedAt)
							: DateTime.now
						const next = SavedChapters.make(Struct.assign(value, {updatedAt: Option.some(savedAt)}))
						const known = AsyncResult.isSuccess(deviceRegistry.get(shell.account))
						const kept = (yield* snapshot.save(generation, next)) && known
						if (!current()) return
						MutableRef.set(remembered, {generation, kept, savedAt, value: next})
					}
				})
			)
		},
		remembered,
		// Cache first: the saved copy shows until the live read has a value, and stays readable offline.
		withCopy<A, E>(live: Atom.Atom<AsyncResult.AsyncResult<A, E>>, select: (saved: SavedChapters) => Option.Option<A>) {
			return Atom.readable(
				get => {
					const result = get(live)
					if (Option.isSome(AsyncResult.value(result)) || denied(result)) return result
					const generation = get(shell.credentials)
					const account = get(shell.account)
					if (get(shell.blocked) || denied(account) || Option.contains(get(refusedAtom), generation)) return result
					if (!AsyncResult.isSuccess(account) && Predicate.isUndefined(get(availableAtom))) return result
					const cached = MutableRef.get(remembered)
					if (cached.generation !== generation) return result
					return Option.match(select(cached.value), {
						onNone: () => result,
						onSome: value =>
							savedRead(value, cached.savedAt, {
								live: result,
								waiting:
									AsyncResult.isInitial(get(slowAtom)) &&
									get(shell.reachable) &&
									!AsyncResult.isFailure(result) &&
									!AsyncResult.isFailure(account)
							})
					})
				},
				() => deviceRegistry.refresh(live)
			)
		}
	}
})
