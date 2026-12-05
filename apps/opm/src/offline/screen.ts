import {Boolean, Cause, Effect, Equal, Filter, MutableRef, Option, Semaphore, Stream, pipe, Array} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {Router} from 'effect/ui'

import type {Absent} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'

import type {Manifest} from '#chapters/contract.ts'
import {PageDevice, SavedChapters} from '#chapters/shared.ts'
import type {SeriesResumes} from '#chapters/shared.ts'
import {OpmRoute} from '#library/screen.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

const offlineRead = AuthError.make({error: 'temporarily_unavailable', message: SAVED_VIEW})

function rememberedSeries(saved: SavedChapters) {
	return {
		...saved.seriesResumes,
		...(saved.resume !== undefined && {[saved.resume.series]: saved.resume.number})
	} satisfies SeriesResumes
}

export const chapterSnapshot = Effect.gen(function* () {
	const shell = yield* Shell
	const device = Option.getOrUndefined(yield* Effect.serviceOption(PageDevice))
	const snapshot = shell.snapshot(SavedChapters)
	const copy = Option.getOrUndefined(yield* snapshot.load)
	const remembered = MutableRef.make({generation: 0, value: copy?.value ?? SavedChapters.make({manifests: []})})
	const permit = Semaphore.makeUnsafe(1)
	const refusedAtom = Atom.keepAlive(Atom.make(Option.none<number>()))
	const deviceRegistry = yield* AtomRegistry.AtomRegistry
	const availableAtom = Atom.readable(get => {
		if (
			copy === undefined ||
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
		if (found !== undefined && AsyncResult.isFailure(get(shell.account))) return found.signOut
		return undefined
	})
	// The chapter read last, once the account read has failed and the saved copy stands in for it.
	const resumeAtom = Atom.readable(get => {
		if (get(offlineAtom) === undefined) return undefined
		return get(availableAtom)?.value.resume
	})
	if (device !== undefined && copy !== undefined) {
		yield* pipe(
			copy.value.manifests,
			Effect.forEach(device.manifest, {concurrency: 1, discard: true}),
			Effect.ignore({log: 'Warn'})
		)
	}

	return {
		device,
		offlineAtom,
		refusedAtom,
		remember(generation: number, patch: Partial<SavedChapters>, revision?: Manifest) {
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
					const base = Boolean.match(same, {
						onFalse: () => SavedChapters.make({manifests: []}),
						onTrue: () => before.value
					})
					const value = {...base, ...patch}
					if (patch.resume !== undefined) {
						value.seriesResumes = {...rememberedSeries(base), [patch.resume.series]: patch.resume.number}
						// Only the iPhone reopens the root itself; the web keeps Back at the index.
						if (device === undefined) delete value.resume
					}
					if (revision !== undefined) {
						value.manifests = Array.take(
							[revision, ...Array.filter(base.manifests, item => item.key !== revision.key)],
							24
						)
					}
					if (!same || !Equal.equals(value, base)) {
						yield* snapshot.save(generation, value)
						if (!current()) return
						MutableRef.set(remembered, {generation, value})
					}
					if (revision !== undefined && device !== undefined) {
						yield* Effect.ignore(device.manifest(revision), {log: 'Warn'})
					}
				})
			)
		},
		remembered,
		reopen: Effect.provideService(
			Effect.gen(function* () {
				const router = yield* Router.Router
				const start = router.location()
				if (start.url !== '/' || (device !== undefined && !(yield* device.reopenDefault))) return
				yield* pipe(
					Atom.toStream(resumeAtom),
					Stream.filterMap(Filter.fromPredicateOption(Option.fromUndefinedOr)),
					Stream.take(1),
					Stream.runForEach(chapter => {
						if (router.location() !== start || deviceRegistry.get(resumeAtom) === undefined) return Effect.void
						const route = OpmRoute.Library({params: {}, search: {chapter: chapter.number, series: chapter.series}})
						if (device === undefined) return router.replace(route)
						return router.push(route)
					})
				)
			}),
			AtomRegistry.AtomRegistry,
			deviceRegistry
		),
		resumes(generation: number) {
			const stored = MutableRef.get(remembered)
			if (
				stored.generation !== generation ||
				deviceRegistry.get(shell.credentials) !== generation ||
				deviceRegistry.get(shell.blocked) ||
				Option.contains(deviceRegistry.get(refusedAtom), generation)
			) {
				return {}
			}
			return rememberedSeries(stored.value)
		},
		shell,
		withCopy<A, E>(live: Atom.Atom<AsyncResult.AsyncResult<A, E>>, select: (saved: SavedChapters) => A | Absent) {
			return Atom.readable(
				get => {
					const result = get(live)
					if (Option.isSome(AsyncResult.value(result))) return result
					const generation = get(shell.credentials)
					if (get(shell.blocked) || Option.contains(get(refusedAtom), generation)) return result
					if (!AsyncResult.isFailure(get(shell.account)) && !AsyncResult.isFailure(result)) return result
					if (AsyncResult.isFailure(result) && isDeniedCause(result.cause)) return result
					const cached = MutableRef.get(remembered)
					if (cached.generation !== generation) return result
					const value = select(cached.value)
					if (value === undefined) return result
					return AsyncResult.failureWithPrevious(Cause.fail(offlineRead), {
						previous: Option.some(AsyncResult.success(value))
					})
				},
				() => deviceRegistry.refresh(live)
			)
		}
	}
})
