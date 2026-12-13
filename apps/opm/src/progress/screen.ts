import {
	Array,
	Cause,
	Effect,
	Equal,
	Exit,
	Function,
	HashMap,
	HashSet,
	MutableRef,
	Option,
	Semaphore,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import type {Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import {ReadingWrite, keyOf} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion, ReadingTurn} from '#chapters/contract.ts'
import {amendPlace, pendingPlaces} from '#chapters/shared.ts'
import type {Places, Progress} from '#chapters/shared.ts'

// The versions each chapter was opened at and last saved over, for the reader's current sign-in.
type Chain = {
	generation: number
	versions: HashMap.HashMap<ChapterKey, {opened: HashSet.HashSet<number>; saved: ProgressVersion}>
}

// A turn builds on the version this reader last saved over the one it opened, else on the one it opened; a new sign-in starts the chain again.
function baseOf(chain: MutableRef.MutableRef<Chain>, generation: number, update: ReadingTurn) {
	if (MutableRef.get(chain).generation !== generation) MutableRef.set(chain, {generation, versions: HashMap.empty()})
	return pipe(
		HashMap.get(MutableRef.get(chain).versions, keyOf(update.position)),
		Option.filter(
			point =>
				!Option.contains(update.mark, true) &&
				point.saved.epoch === update.base.epoch &&
				HashSet.has(point.opened, update.base.version)
		),
		Option.match({onNone: () => update.base, onSome: point => point.saved})
	)
}

export function progressWrites<E extends {readonly message: string}, P>(
	registry: AtomRegistry.AtomRegistry,
	access: {active: (generation: number) => boolean; recheck: () => void},
	placesAtom: Atom.Writable<Places, Places>,
	progressAtom: Atom.Atom<AsyncResult.AsyncResult<Progress, P>>,
	write: (update: ReadingTurn, active: () => boolean) => Effect.Effect<ReadingWrite, E>
) {
	const sequence = MutableRef.make(0)
	const writePermit = Semaphore.makeUnsafe(1)
	const chain = MutableRef.make<Chain>({generation: -1, versions: HashMap.empty()})

	// Starting the next command must leave the preceding write's registry alive.
	return Effect.fnUntraced(function* (request: {
		generation: number
		readerVisit: number
		updates: readonly ReadingTurn[]
	}) {
		if (!access.active(request.generation)) return

		if (Array.isReadonlyArrayEmpty(request.updates)) return
		const order = MutableRef.incrementAndGet(sequence)
		registry.set(
			placesAtom,
			Array.reduce(
				request.updates,
				pendingPlaces(registry.get(placesAtom), AsyncResult.value(registry.get(progressAtom))),
				(pending, update) =>
					HashMap.set(pending, keyOf(update.position), {
						...update,
						problem: Option.none(),
						readerVisit: request.readerVisit,
						saving: true,
						sequence: order,
						stale: Option.none()
					})
			)
		)
		function amended(key: ChapterKey, problem: string, options: {readonly stale: boolean}) {
			registry.set(placesAtom, amendPlace(registry.get(placesAtom), key, order, problem, options))
		}
		yield* writePermit.withPermit(
			Effect.forEach(
				request.updates,
				Effect.fnUntraced(function* (update) {
					if (!access.active(request.generation)) return
					const key = keyOf(update.position)
					const base = baseOf(chain, request.generation, update)
					if (!Equal.equals(base, update.base)) {
						registry.set(
							placesAtom,
							HashMap.modify(registry.get(placesAtom), key, place =>
								place.sequence === order ? {...place, base} : place
							)
						)
					}
					const result = yield* Effect.exit(write({...update, base}, () => access.active(request.generation)))
					if (!access.active(request.generation)) return
					if (Exit.isFailure(result) && isDeniedCause(result.cause)) {
						registry.set(placesAtom, HashMap.empty())
						access.recheck()
						return
					}
					if (Exit.isFailure(result)) {
						amended(
							key,
							Option.match(Cause.findErrorOption(result.cause), {
								onNone: Function.constant('The reading position could not be saved.'),
								onSome: error => error.message
							}),
							{stale: false}
						)
						return
					}
					if (ReadingWrite.isAnyOf(['Stale'])(result.value)) {
						amended(key, 'The saved position changed before this turn could be saved.', {stale: true})
						return
					}
					// Only this request's own places become eligible for removal by the live stream.
					registry.set(
						placesAtom,
						HashMap.modify(registry.get(placesAtom), key, place =>
							place.sequence === order ? {...place, base, saving: false} : place
						)
					)
					const state = MutableRef.get(chain)
					const previous = Option.getOrUndefined(HashMap.get(state.versions, key))
					const lineage =
						previous !== undefined && Equal.equals(previous.saved, base) ? previous.opened : HashSet.empty<number>()
					const versions = Option.contains(update.mark, true)
						? HashMap.remove(state.versions, key)
						: HashMap.set(state.versions, key, {opened: HashSet.add(lineage, base.version), saved: result.value.base})
					MutableRef.set(chain, {...state, versions})
				}),
				{concurrency: 1, discard: true}
			)
		)
	})
}
