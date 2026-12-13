import {Cause, Effect, Equal, MutableRef, Option, Predicate, Semaphore, Array} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import type {ChapterEntry, Manifest} from '#chapters/contract.ts'
import {PageDevice, SavedChapters} from '#chapters/shared.ts'
import type {Progress} from '#chapters/shared.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

const offlineRead = AuthError.make({message: SAVED_VIEW, reason: AuthReason.cases.Unavailable.make({})})

export const NOTHING_SAVED = SavedChapters.make({catalogue: Option.none(), manifests: [], progress: Option.none()})

export type RememberOptions = {
	readonly catalogue?: readonly ChapterEntry[]
	readonly progress?: Progress
	readonly revision?: Manifest
}

export const chapterSnapshot = Effect.gen(function* () {
	const shell = yield* Shell
	const device = Option.getOrUndefined(yield* Effect.serviceOption(PageDevice))
	const snapshot = shell.snapshot(SavedChapters)
	const copy = Option.getOrUndefined(yield* snapshot.load)
	const remembered = MutableRef.make({generation: 0, value: copy?.value ?? NOTHING_SAVED})
	const permit = Semaphore.makeUnsafe(1)
	const refusedAtom = Atom.keepAlive(Atom.make(Option.none<number>()))
	const deviceRegistry = yield* AtomRegistry.AtomRegistry
	const availableAtom = Atom.readable(get => {
		if (
			Predicate.isUndefined(copy) ||
			get(shell.blocked) ||
			Option.contains(get(refusedAtom), 0) ||
			get(shell.credentials) !== 0
		) {
			return undefined
		}
		if (!denied(get(shell.account))) return copy
		return undefined
	})
	const offlineAtom = Atom.readable(get => {
		const found = get(availableAtom)
		if (Predicate.isNotUndefined(found) && AsyncResult.isFailure(get(shell.account))) return Option.some(found.signOut)
		return Option.none()
	})
	if (Predicate.isNotUndefined(device) && Predicate.isNotUndefined(copy)) {
		yield* Effect.forEach(
			copy.value.manifests,
			manifest =>
				Effect.ignore(device.manifest(manifest), {
					log: 'Warn',
					message: 'A saved chapter manifest could not be restored'
				}),
			{concurrency: 1, discard: true}
		)
	}

	return {
		device,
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
							AsyncResult.isSuccess(deviceRegistry.get(shell.account))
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
						progress: Option.orElse(Option.fromUndefinedOr(options.progress), () => base.progress)
					})
					if (!same || !Equal.equals(value, base)) {
						yield* snapshot.save(generation, value)
						if (!current()) return
						MutableRef.set(remembered, {generation, value})
					}
					if (Option.isSome(revision) && Predicate.isNotUndefined(device)) {
						yield* Effect.ignore(device.manifest(revision.value), {log: 'Warn'})
					}
				})
			)
		},
		remembered,
		shell,
		withCopy<A, E>(
			live: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
			select: (saved: SavedChapters) => Option.Option<A>,
			options: {immediate?: boolean} = {}
		) {
			return Atom.readable(
				get => {
					const result = get(live)
					if (Option.isSome(AsyncResult.value(result))) return result
					const generation = get(shell.credentials)
					if (get(shell.blocked) || Option.contains(get(refusedAtom), generation)) return result
					if (
						Option.isNone(get(offlineAtom)) &&
						(!AsyncResult.isSuccess(get(shell.account)) ||
							(options.immediate !== true && !AsyncResult.isFailure(result)))
					) {
						return result
					}
					if (AsyncResult.isFailure(result) && isDeniedCause(result.cause)) return result
					const cached = MutableRef.get(remembered)
					if (cached.generation !== generation) return result
					return Option.match(select(cached.value), {
						onNone: () => result,
						onSome: value =>
							AsyncResult.failureWithPrevious(Cause.fail(offlineRead), {
								previous: Option.some(AsyncResult.success(value))
							})
					})
				},
				() => deviceRegistry.refresh(live)
			)
		}
	}
})
