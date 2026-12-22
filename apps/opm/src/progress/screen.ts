import {
	Predicate,
	Struct,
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
	Schema,
	Semaphore,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import type {Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {WriteError} from '@deslop/runtime/client/protocol'

import {ReadingIntent, ReadingWrite, ReadingSave, byReadTime} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion} from '#chapters/contract.ts'
import {Place, PlaceState, Unsent, pendingPlaces, settlePlace} from '#chapters/shared.ts'
import type {PlannedSave, Places, Progress} from '#chapters/shared.ts'
import {isSettled, rebased} from '#progress/shared.ts'
import type {UnsentPlaces} from '#progress/shared.ts'

// The versions each chapter was opened at and last saved over, for the reader's current sign-in.
type Chain = {
	generation: number
	versions: HashMap.HashMap<ChapterKey, {opened: HashSet.HashSet<number>; saved: ProgressVersion}>
}

// A turn builds on the version this reader last saved over the one it opened, else on the one it opened; a mark never does, and a new sign-in starts the chain again.
function chainedBase(chain: MutableRef.MutableRef<Chain>, generation: number, save: PlannedSave) {
	if (MutableRef.get(chain).generation !== generation) MutableRef.set(chain, {generation, versions: HashMap.empty()})
	return pipe(
		HashMap.get(MutableRef.get(chain).versions, save.intent.chapter),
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
					HashMap.set(
						pending,
						update.intent.chapter,
						Place.make(
							Struct.assign(update, {
								readerVisit: request.readerVisit,
								sequence: order,
								state: PlaceState.cases.Saving.make({})
							})
						)
					)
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
					const base = chainedBase(chain, request.generation, update)
					if (!Equal.equals(base, update.base)) {
						registry.set(
							placesAtom,
							HashMap.modify(registry.get(placesAtom), update.intent.chapter, place =>
								place.sequence === order ? Place.make(Struct.assign(place, {base})) : place
							)
						)
					}
					const result = yield* Effect.exit(
						write(ReadingSave.make({base, intent: update.intent}), () => access.active(request.generation))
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
						settled(update.intent.chapter, PlaceState.cases.Failed.make({problem}))
						return
					}
					if (ReadingWrite.isAnyOf(['Stale'])(result.value)) {
						settled(
							update.intent.chapter,
							PlaceState.cases.Stale.make({problem: 'The saved position changed before this could be saved.'})
						)
						return
					}
					// Only this request's own places become eligible for removal by the live stream.
					settled(update.intent.chapter, PlaceState.cases.Saved.make({at: result.value.base}))
					const state = MutableRef.get(chain)
					const previous = Option.getOrUndefined(HashMap.get(state.versions, update.intent.chapter))
					const lineage =
						Predicate.isNotUndefined(previous) && Equal.equals(previous.saved, base)
							? previous.opened
							: HashSet.empty<number>()
					const versions = ReadingIntent.isAnyOf(['Mark'])(update.intent)
						? HashMap.remove(state.versions, update.intent.chapter)
						: HashMap.set(state.versions, update.intent.chapter, {
								opened: HashSet.add(lineage, base.version),
								saved: result.value.base
							})
					MutableRef.set(chain, {...state, versions})
				}),
				{concurrency: 1, discard: true}
			)
		)
	})
}

// How a kept place stands after one send: again when the server's answer leaves something to send at once, later when it gave none.
export type SendStep = typeof SendStep.Type
export const SendStep = Schema.Literals(['again', 'done', 'later'])

// Sends the places an iPhone kept, one at a time. A round answers whether it is done: whatever the server neither took nor refused stays kept and is tried again.
export function unsentWrites<E>(
	registry: AtomRegistry.AtomRegistry,
	access: {active: (generation: number) => boolean; recheck: () => void},
	unsentAtom: Atom.Writable<UnsentPlaces, UnsentPlaces>,
	write: (save: ReadingSave, active: () => boolean) => Effect.Effect<ReadingWrite, E>
) {
	// What the live progress said first already moved the place on, or left it for a page turned since; a later answer says nothing about that one.
	function change(key: ChapterKey, over: ProgressVersion, next: (place: Unsent) => Option.Option<Unsent>) {
		registry.set(
			unsentAtom,
			HashMap.modifyAt(
				registry.get(unsentAtom),
				key,
				Option.flatMap(kept => (Equal.equals(kept.base, over) ? next(kept) : Option.some(kept)))
			)
		)
	}
	const send = Effect.fnUntraced(function* (generation: number, key: ChapterKey) {
		const place = Option.getOrUndefined(HashMap.get(registry.get(unsentAtom), key))
		if (Predicate.isUndefined(place) || isSettled(place) || !access.active(generation)) return 'done' as const
		const position = place.position
		// Marked before it leaves: the app can close, or the connection drop, with the server already standing there.
		change(key, place.base, kept =>
			Option.some(Unsent.make(Struct.assign(kept, {sent: Array.dedupe([...kept.sent, position])})))
		)
		const result = yield* Effect.exit(
			write(
				ReadingSave.make({
					base: place.base,
					intent: ReadingIntent.cases.Resume.make({
						chapter: key,
						done: position.done,
						page: position.page,
						readAt: position.readAt
					})
				}),
				() => access.active(generation)
			)
		)
		// Another sign-in by now has places of its own, which this answer says nothing about.
		if (!access.active(generation)) return 'done' as const
		if (Exit.isFailure(result)) {
			if (isDeniedCause(result.cause)) {
				registry.set(unsentAtom, HashMap.empty())
				access.recheck()
				return 'done' as const
			}
			// The request never left, so the server cannot stand at this place.
			if (
				Option.exists(
					Cause.findErrorOption(result.cause),
					error => Schema.is(WriteError)(error) && error.outcome === 'unchanged'
				)
			) {
				change(key, place.base, kept => Option.some(Unsent.make(Struct.assign(kept, {sent: place.sent}))))
			}
			return 'later' as const
		}
		const answer = result.value
		change(key, place.base, kept =>
			ReadingWrite.match(answer, {
				Saved: saved =>
					Option.some(Unsent.make(Struct.assign(kept, {base: saved.base, seen: Option.some(position), sent: []}))),
				// This one was refused, so only one sent before it can be what the server holds.
				Stale: server => rebased(Unsent.make(Struct.assign(kept, {sent: place.sent})), server)
			})
		)
		return 'again' as const
	})
	return Effect.fnUntraced(function* (generation: number) {
		// In the order they were read, which holds even where the server can only go by when each arrives. One chapter it cannot take now does not hold back the others.
		return Array.every(
			yield* pipe(
				HashMap.values(registry.get(unsentAtom)),
				Array.sortWith(place => place.position.readAt, byReadTime),
				Effect.forEach(
					place => Effect.repeat(send(generation, place.key), {until: (step: SendStep) => step !== 'again'}),
					{concurrency: 1}
				)
			),
			step => step === 'done'
		)
	})
}
