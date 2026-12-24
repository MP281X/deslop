import {DateTime, Effect, Equal, MutableRef, Option, Predicate, Semaphore, Struct, Array, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {savedRead} from '@deslop/runtime/client/snapshot'

import {Manifest} from '#chapters/contract.ts'
import type {ProgressPoint, ReadingSave} from '#chapters/contract.ts'
import {PageDevice, SavedChapters, withoutCovers} from '#chapters/shared.ts'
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
	const device = Option.getOrUndefined(yield* Effect.serviceOption(PageDevice))
	const snapshot = shell.snapshot(SavedChapters, {compact: withoutCovers})
	const copy = Option.getOrUndefined(yield* snapshot.load)
	const launched = yield* DateTime.now
	const remembered = MutableRef.make({
		generation: 0,
		// Whether the device's storage holds the value, so one it could not take is written again.
		kept: true,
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
	// Whether the screen is the saved copy rather than an admitted account, and that copy's sign-out marker.
	const offlineAtom = Atom.readable(get => {
		const found = get(availableAtom)
		if (Predicate.isNotUndefined(found) && !AsyncResult.isSuccess(get(shell.account))) return Option.some(found.signOut)
		return Option.none()
	})
	// Only page lists the reader can show matter, and restoring them only touches memory.
	if (Predicate.isNotUndefined(device) && Predicate.isNotUndefined(copy)) {
		yield* pipe(
			copy.value.manifests,
			Array.filter(Manifest.isAnyOf(['Selected'])),
			Effect.forEach(
				manifest =>
					Effect.ignore(device.manifest(manifest), {
						log: 'Warn',
						message: 'A saved chapter manifest could not be restored'
					}),
				{concurrency: 'unbounded', discard: true}
			)
		)
	}

	return {
		device,
		// What this device holds for the credentials in use, which a new connection continues from.
		held() {
			const found = MutableRef.get(remembered)
			return found.generation === deviceRegistry.get(shell.credentials) ? found.value : NOTHING_SAVED
		},
		offlineAtom,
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
					const value: SavedChapters = SavedChapters.make({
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
						const kept = yield* snapshot.save(generation, next)
						if (!current()) return
						MutableRef.set(remembered, {generation, kept, savedAt, value: next})
					}
					if (Option.isSome(revision) && Predicate.isNotUndefined(device)) {
						yield* Effect.ignore(device.manifest(revision.value), {log: 'Warn'})
					}
				})
			)
		},
		remembered,
		shell,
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
