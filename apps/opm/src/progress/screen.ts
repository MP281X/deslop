import {Array, Cause, Effect, Equal, Exit, HashMap, MutableRef, Option, Semaphore} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import {ReadingWrite, keyOf} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion, ChapterIdentity, ReadingTurn} from '#chapters/contract.ts'
import {amendPlace, pendingPlaces} from '#chapters/shared.ts'
import type {Places, Progress} from '#chapters/shared.ts'
import type {chapterSnapshot} from '#offline/screen.ts'

export function progressWrites<E extends {readonly message: string}, P>(
	snapshot: Effect.Success<typeof chapterSnapshot>,
	placesAtom: Atom.Writable<Places, Places>,
	progressAtom: Atom.Atom<AsyncResult.AsyncResult<Progress, P>>,
	write: (get: Atom.FnContext, update: ReadingTurn) => Effect.Effect<ReadingWrite, E>
) {
	const sequence = MutableRef.make(0)
	const writePermit = Semaphore.makeUnsafe(1)
	const chain = MutableRef.make({
		generation: -1,
		versions: HashMap.empty<ChapterKey, {opened: ProgressVersion; saved: ProgressVersion}>()
	})

	return Atom.keepAlive(
		Atom.fn(
			Effect.fnUntraced(function* (
				request: {generation: number; readerVisit: number; resume?: ChapterIdentity; updates: readonly ReadingTurn[]},
				get: Atom.FnContext
			) {
				function active() {
					return (
						request.generation === get(snapshot.shell.credentials) &&
						!get(snapshot.shell.blocked) &&
						Option.isSome(AsyncResult.value(get(snapshot.shell.account)))
					)
				}
				if (!active()) return

				if (request.resume !== undefined) yield* snapshot.remember(request.generation, {resume: request.resume})
				if (Array.isReadonlyArrayEmpty(request.updates)) return
				const order = MutableRef.incrementAndGet(sequence)
				if (active()) {
					get.set(
						placesAtom,
						Array.reduce(
							request.updates,
							pendingPlaces(get(placesAtom), Option.getOrUndefined(AsyncResult.value(get(progressAtom)))),
							(pending, update) =>
								HashMap.set(pending, keyOf(update.position), {
									...update,
									readerVisit: request.readerVisit,
									sequence: order
								})
						)
					)
				}
				function amended(key: ChapterKey, problem: string, options: {readonly stale: boolean}) {
					get.set(placesAtom, amendPlace(get(placesAtom), key, order, problem, options))
				}
				// A turn builds on the version this reader last saved over the one it opened, else on the one it opened.
				function baseOf(key: ChapterKey, update: ReadingTurn) {
					if (MutableRef.get(chain).generation !== request.generation) {
						MutableRef.set(chain, {generation: request.generation, versions: HashMap.empty()})
					}
					const point = Option.getOrUndefined(HashMap.get(MutableRef.get(chain).versions, key))
					return point !== undefined && update.mark !== true && Equal.equals(point.opened, update.base)
						? point.saved
						: update.base
				}
				yield* writePermit.withPermit(
					Effect.forEach(
						request.updates,
						Effect.fnUntraced(function* (update) {
							if (!active()) return
							const key = keyOf(update.position)
							const result = yield* Effect.exit(write(get, {...update, base: baseOf(key, update)}))
							if (Exit.isFailure(result) && isDeniedCause(result.cause)) {
								if (active()) get.set(placesAtom, HashMap.empty())
								snapshot.shell.recheck()
								return
							}
							if (Exit.isFailure(result)) {
								const error = Option.getOrUndefined(Cause.findErrorOption(result.cause))
								if (active()) amended(key, error?.message ?? 'The reading position could not be saved.', {stale: false})
								return
							}
							if (!active()) return
							if (ReadingWrite.isAnyOf(['Stale'])(result.value)) {
								amended(key, 'The saved position changed before this turn could be saved.', {stale: true})
								return
							}
							const state = MutableRef.get(chain)
							const versions =
								update.mark === true
									? HashMap.remove(state.versions, key)
									: HashMap.set(state.versions, key, {opened: update.base, saved: result.value.base})
							MutableRef.set(chain, {...state, versions})
						}),
						{concurrency: 1, discard: true}
					)
				)
			}),
			{concurrent: true}
		)
	)
}
