import {Cause, Effect, Equal, Filter, Function, MutableRef, Option, Semaphore, Stream, pipe, Array} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {Router} from 'effect/ui'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import type {ChapterEntry, ChapterIdentity, Manifest} from '#chapters/contract.ts'
import {PageDevice, SavedChapters} from '#chapters/shared.ts'
import type {Progress, SeriesResumes} from '#chapters/shared.ts'
import {OpmRoute} from '#library/screen.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

const offlineRead = AuthError.make({
	cause: Option.none(),
	message: SAVED_VIEW,
	reason: AuthReason.cases.Unavailable.make({})
})

export const NO_RESUMES = {manga: Option.none(), webcomic: Option.none()} satisfies SeriesResumes

export const NOTHING_SAVED = SavedChapters.make({
	catalogue: Option.none(),
	manifests: [],
	progress: Option.none(),
	resume: Option.none(),
	seriesResumes: Option.none()
})

function rememberedSeries(saved: SavedChapters) {
	const series = Option.getOrElse(saved.seriesResumes, () => NO_RESUMES)
	return Option.match(saved.resume, {
		onNone: () => series,
		onSome: resume => ({...series, [resume.series]: Option.some(resume.number)}) satisfies SeriesResumes
	})
}

export type RememberOptions = {
	readonly catalogue?: readonly ChapterEntry[]
	readonly progress?: Progress
	readonly resume?: ChapterIdentity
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
		if (found !== undefined && AsyncResult.isFailure(get(shell.account))) return Option.some(found.signOut)
		return Option.none()
	})
	// The chapter read last, once the account read has failed and the saved copy stands in for it.
	const resumeAtom = Atom.readable(get => {
		if (Option.isNone(get(offlineAtom))) return Option.none()
		return Option.flatMap(Option.fromUndefinedOr(get(availableAtom)), found => found.value.resume)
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
					const resume = Option.fromUndefinedOr(options.resume)
					const revision = Option.fromUndefinedOr(options.revision)
					const value: SavedChapters = {
						catalogue: Option.orElse(Option.fromUndefinedOr(options.catalogue), () => base.catalogue),
						manifests: Option.match(revision, {
							onNone: () => base.manifests,
							onSome: shown => Array.take([shown, ...Array.filter(base.manifests, item => item.key !== shown.key)], 24)
						}),
						progress: Option.orElse(Option.fromUndefinedOr(options.progress), () => base.progress),
						// Only the iPhone reopens the root itself; the web keeps Back at the index.
						resume:
							device === undefined && Option.isSome(resume) ? Option.none() : Option.orElse(resume, () => base.resume),
						seriesResumes: Option.match(resume, {
							onNone: () => base.seriesResumes,
							onSome: chapter => Option.some({...rememberedSeries(base), [chapter.series]: Option.some(chapter.number)})
						})
					}
					if (!same || !Equal.equals(value, base)) {
						yield* snapshot.save(generation, value)
						if (!current()) return
						MutableRef.set(remembered, {generation, value})
					}
					if (Option.isSome(revision) && device !== undefined) {
						yield* Effect.ignore(device.manifest(revision.value), {log: 'Warn'})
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
				yield* Atom.toStream(resumeAtom).pipe(
					Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
					Stream.take(1),
					Stream.runForEach(chapter => {
						if (router.location() !== start || Option.isNone(deviceRegistry.get(resumeAtom))) return Effect.void
						const route = OpmRoute.Library({
							params: {},
							search: {chapter: Option.some(chapter.number), series: Option.some(chapter.series)}
						})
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
				return NO_RESUMES
			}
			return rememberedSeries(stored.value)
		},
		shell,
		withCopy<A, E>(live: Atom.Atom<AsyncResult.AsyncResult<A, E>>, select: (saved: SavedChapters) => Option.Option<A>) {
			return Atom.readable(
				get => {
					const result = get(live)
					if (Option.isSome(AsyncResult.value(result))) return result
					const generation = get(shell.credentials)
					if (get(shell.blocked) || Option.contains(get(refusedAtom), generation)) return result
					const account = get(shell.account)
					if (denied(account) || AsyncResult.isInitial(account)) return result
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
