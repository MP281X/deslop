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

import {ReadingIntent, ReadingWrite, keyOf} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion, ReadingSave} from '#chapters/contract.ts'
import {PlaceState, pendingPlaces, settlePlace} from '#chapters/shared.ts'
import type {PlannedSave, Places, Progress} from '#chapters/shared.ts'

// The versions each chapter was opened at and last saved over, for the reader's current sign-in.
type Chain = {
	generation: number
	versions: HashMap.HashMap<ChapterKey, {opened: HashSet.HashSet<number>; saved: ProgressVersion}>
}

// A turn builds on the version this reader last saved over the one it opened, else on the one it opened; a mark never does, and a new sign-in starts the chain again.
function chainedBase(chain: MutableRef.MutableRef<Chain>, generation: number, save: ReadingSave) {
	if (MutableRef.get(chain).generation !== generation) MutableRef.set(chain, {generation, versions: HashMap.empty()})
	return pipe(
		HashMap.get(MutableRef.get(chain).versions, keyOf(save.intent.chapter)),
		Option.filter(
			point =>
				!ReadingIntent.isAnyOf(['Mark'])(save.intent) &&
				point.saved.epoch === save.base.epoch &&
				HashSet.has(point.opened, save.base.version)
		),
		Option.match({onNone: () => save.base, onSome: point => point.saved})
	)
}

// Each intent is written once, in order. A failure stays with its chapter as a typed place, never sent again by itself.
export function progressWrites<E extends {readonly message: string}, P>(
	registry: AtomRegistry.AtomRegistry,
	access: {active: (generation: number) => boolean; recheck: () => void},
	placesAtom: Atom.Writable<Places, Places>,
	progressAtom: Atom.Atom<AsyncResult.AsyncResult<Progress, P>>,
	write: (save: ReadingSave, active: () => boolean) => Effect.Effect<ReadingWrite, E>
) {
	const sequence = MutableRef.make(0)
	const writePermit = Semaphore.makeUnsafe(1)
	const chain = MutableRef.make<Chain>({generation: -1, versions: HashMap.empty()})

	// Starting the next command must leave the preceding write's registry alive.
	return Effect.fnUntraced(function* (request: {
		generation: number
		readerVisit: number
		updates: readonly PlannedSave[]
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
					HashMap.set(pending, keyOf(update.intent.chapter), {
						...update,
						readerVisit: request.readerVisit,
						sequence: order,
						state: PlaceState.cases.Saving.make({})
					})
			)
		)
		function settled(key: ChapterKey, state: PlaceState) {
			registry.set(placesAtom, settlePlace(registry.get(placesAtom), key, order, state))
		}
		yield* writePermit.withPermit(
			Effect.forEach(
				request.updates,
				Effect.fnUntraced(function* (update) {
					if (!access.active(request.generation)) return
					const key = keyOf(update.intent.chapter)
					const base = chainedBase(chain, request.generation, update)
					if (!Equal.equals(base, update.base)) {
						registry.set(
							placesAtom,
							HashMap.modify(registry.get(placesAtom), key, place =>
								place.sequence === order ? {...place, base} : place
							)
						)
					}
					const result = yield* Effect.exit(
						write({base, intent: update.intent}, () => access.active(request.generation))
					)
					if (!access.active(request.generation)) return
					if (Exit.isFailure(result) && isDeniedCause(result.cause)) {
						registry.set(placesAtom, HashMap.empty())
						access.recheck()
						return
					}
					if (Exit.isFailure(result)) {
						const problem = Option.match(Cause.findErrorOption(result.cause), {
							onNone: Function.constant('The reading position could not be saved.'),
							onSome: error => error.message
						})
						settled(key, PlaceState.cases.Failed.make({problem}))
						return
					}
					if (ReadingWrite.isAnyOf(['Stale'])(result.value)) {
						settled(
							key,
							PlaceState.cases.Stale.make({problem: 'The saved position changed before this could be saved.'})
						)
						return
					}
					// Only this request's own places become eligible for removal by the live stream.
					settled(key, PlaceState.cases.Saved.make({at: result.value.base}))
					const state = MutableRef.get(chain)
					const previous = Option.getOrUndefined(HashMap.get(state.versions, key))
					const lineage =
						previous !== undefined && Equal.equals(previous.saved, base) ? previous.opened : HashSet.empty<number>()
					const versions = ReadingIntent.isAnyOf(['Mark'])(update.intent)
						? HashMap.remove(state.versions, key)
						: HashMap.set(state.versions, key, {opened: HashSet.add(lineage, base.version), saved: result.value.base})
					MutableRef.set(chain, {...state, versions})
				}),
				{concurrency: 1, discard: true}
			)
		)
	})
}
