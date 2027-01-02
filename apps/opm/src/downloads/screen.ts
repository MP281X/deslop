import {
	Array,
	Deferred,
	Duration,
	Effect,
	Exit,
	Function,
	HashSet,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Command, Component} from 'effect/ui'

import {ChapterKey} from '#chapters/contract.ts'
import type {Model} from '#chapters/screen.ts'
import {PageDevice} from '#chapters/shared.ts'
import type {PageRequest} from '#chapters/shared.ts'

export const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}

// A page or cover that did not come: `waits` before it is asked for again, `asked` since, `missing` once it was asked for often enough, or `gone` as its host says it does not have it.
export class Lost extends Schema.Class<Lost, {readonly brand: unique symbol}>('opm/Lost')({
	chapter: ChapterKey,
	state: Schema.Literals(['asked', 'gone', 'missing', 'waits']),
	// How often it failed since somebody last asked.
	times: Schema.Natural,
	// Whether the server was told, so it looks for another.
	told: Schema.Boolean
}) {}

// How long each failure is left alone before the picture is asked for again. After the last it is missing.
const WAITS = Array.map([1, 5, 25], Duration.seconds)

export const WaitToRetry = Command.make('Opm/WaitToRetry', {args: {times: Schema.Natural}}, request =>
	Effect.sleep(WAITS[Number.decrement(request.times)] ?? Duration.zero)
)

// A cover is also its chapter's first page, so what fails for one while the other waits counts once.
export function pictureLost(model: Model, picture: {chapter: ChapterKey; gone: boolean; src: string}): Model {
	const before = Record.get(model.lost, picture.src)
	if (Option.exists(before, lost => lost.state === 'gone' || (lost.state === 'waits' && !picture.gone))) return model
	const times = Number.increment(Option.match(before, {onNone: Function.constant(0), onSome: Struct.get('times')}))
	const next = times > WAITS.length ? ('missing' as const) : ('waits' as const)
	const lost = Lost.make({
		chapter: picture.chapter,
		state: picture.gone ? 'gone' : next,
		times,
		told: Option.exists(before, Struct.get('told'))
	})
	return {...model, lost: Record.set(model.lost, picture.src, lost)}
}

// A wait is over, unless somebody asked for the picture meanwhile.
export function retried(model: Model, wait: {src: string; times: number}): Model {
	const lost = model.lost[wait.src]
	if (lost?.state !== 'waits' || lost.times !== wait.times) return model
	return {...model, lost: {...model.lost, [wait.src]: Lost.make(Struct.assign(lost, {state: 'asked' as const}))}}
}

// Asks afresh for the pictures somebody wants again, but never for one that is gone.
export function askAgain(model: Model, wanted: (lost: Lost) => boolean): Model {
	return {
		...model,
		lost: Record.map(model.lost, lost =>
			lost.state !== 'gone' && wanted(lost) ? Lost.make(Struct.assign(lost, {state: 'asked' as const, times: 0})) : lost
		)
	}
}

// A page's file on the iPhone, or why there is none.
export function downloadPage(page: {chapter: ChapterKey; index: number; renderer: number; src: string}) {
	return Effect.serviceOption(PageDevice).pipe(
		Effect.flatMap(Effect.fromOption),
		Effect.flatMap(device => device.open({chapter: page.chapter, src: page.src}, {background: false})),
		Effect.match({
			onFailure: error => ({
				gone: Predicate.isTagged(error, 'PageDeviceError') && error.refused,
				uri: Option.none<string>()
			}),
			onSuccess: uri => ({gone: false, uri: Option.some(uri)})
		}),
		Effect.map(found => ({index: page.index, renderer: page.renderer, src: page.src, ...found})),
		Stream.fromEffect
	)
}

type RefusedPage = {readonly chapter: ChapterKey; readonly gone: boolean; readonly src: string}

function fillRounds(
	device: typeof PageDevice.Service,
	pending: readonly PageRequest[],
	delay: number
): Stream.Stream<RefusedPage> {
	if (Array.isReadonlyArrayEmpty(pending)) return Stream.empty
	return Stream.unwrap(
		Effect.gen(function* () {
			const results = yield* Effect.forEach(
				pending,
				page =>
					Effect.match(device.open(page, {background: true}), {
						onFailure: error =>
							Predicate.isTagged(error, 'PageDeviceError') && error.refused
								? ({kind: 'refused', page} as const)
								: ({kind: 'retry', page} as const),
						onSuccess: Function.constant({kind: 'ok', page} as const)
					}),
				{concurrency: 2}
			)
			const refused = Array.flatMap(results, result =>
				result.kind === 'refused' ? [{chapter: result.page.chapter, gone: true, src: result.page.src}] : []
			)
			const remaining = Array.flatMap(results, result => (result.kind === 'retry' ? [result.page] : []))
			const next = Array.isReadonlyArrayEmpty(remaining)
				? Stream.empty
				: Duration.seconds(delay).pipe(
						Effect.sleep,
						Stream.fromEffect,
						Stream.drain,
						Stream.concat(Stream.suspend(() => fillRounds(device, remaining, Number.min(30, delay * 2))))
					)
			return Stream.concat(Stream.fromIterable(refused), next)
		})
	)
}

// Downloads the open chapter's pages in the background at low concurrency so once opened with signal it reads to its last page offline.
// Emits any page refused (404/410) by its host so the server is notified for repair before going offline.
// Transient failures are retried in later rounds with capped backoff so other pages go ahead and no page is silently dropped.
export function fillChapter(pages: readonly PageRequest[]) {
	return Stream.unwrap(
		Effect.map(
			Effect.serviceOption(PageDevice),
			Option.match({
				onNone: Function.constant(Stream.empty),
				onSome: device =>
					Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep('50 millis'))), fillRounds(device, pages, 2))
			})
		)
	)
}

// A file that did not decode is no page.
export const DropPage = Command.make('Opm/DropPage', {args: {uri: Schema.String}}, request =>
	Effect.serviceOption(PageDevice).pipe(
		Effect.flatMap(Option.match({onNone: () => Effect.void, onSome: device => device.drop(request.uri)})),
		Effect.as(Component.noop)
	)
)

// Folder name for a chapter's offline pages: safe on iOS filesystems and unique per series and number.
export function chapterFolder(chapter: ChapterKey) {
	return `${chapter.series}-${chapter.number}`
}

// Whole-chapter LRU pruning: keeps active chapters, then most recently used chapters within both byte and chapter limits.
export function chaptersToDrop(
	entries: readonly {readonly bytes: number; readonly name: string; readonly used: number}[],
	limits: {readonly bytes: number; readonly chapters: number},
	active: HashSet.HashSet<string>
) {
	const [, decisions] = Array.mapAccum(
		pipe(
			entries,
			Array.sortWith(Struct.get('used'), Order.flip(Order.Number)),
			Array.sortWith(entry => (HashSet.has(active, entry.name) ? 0 : 1), Order.Number)
		),
		{bytes: 0, chapters: 0, over: false},
		(state, entry) => {
			const nextBytes = state.bytes + entry.bytes
			const nextChapters = Number.increment(state.chapters)
			if (
				!HashSet.has(active, entry.name) &&
				(state.over || nextBytes > limits.bytes || nextChapters > limits.chapters)
			) {
				return Tuple.make({...state, over: true}, Option.some(entry.name))
			}
			return Tuple.make({bytes: nextBytes, chapters: nextChapters, over: state.over}, Option.none<string>())
		}
	)
	return Array.getSomes(decisions)
}

// Low-concurrency gate where foreground page turns always dequeue ahead of background chapter fill, and a queued background waiter can be promoted to foreground.
export function makePriorityGate(limit: number) {
	const active = MutableRef.make(0)
	const urgent = MutableRef.make(Array.empty<Deferred.Deferred<void>>())
	const later = MutableRef.make(Array.empty<Deferred.Deferred<void>>())

	function release() {
		const [nextUrgent, ...restUrgent] = MutableRef.get(urgent)
		if (Predicate.isNotUndefined(nextUrgent)) {
			MutableRef.set(urgent, restUrgent)
			Deferred.doneUnsafe(nextUrgent, Exit.void)
			return
		}
		const [nextLater, ...restLater] = MutableRef.get(later)
		if (Predicate.isNotUndefined(nextLater)) {
			MutableRef.set(later, restLater)
			Deferred.doneUnsafe(nextLater, Exit.void)
			return
		}
		MutableRef.decrement(active)
	}

	return {
		run: <A, E, R>(
			effect: Effect.Effect<A, E, R>,
			options: {readonly background: boolean; readonly onWaiter?: (promote: () => void) => void}
		) =>
			Effect.uninterruptibleMask(restore =>
				Effect.gen(function* () {
					if (
						MutableRef.get(active) < limit &&
						(!options.background || Array.isReadonlyArrayEmpty(MutableRef.get(urgent)))
					) {
						MutableRef.increment(active)
					} else {
						const waiter = Deferred.makeUnsafe<void>()
						MutableRef.update(options.background ? later : urgent, list => [...list, waiter])
						if (options.background) {
							options.onWaiter?.(() => {
								const current = MutableRef.get(later)
								const next = Array.difference(current, [waiter])
								if (next.length === current.length) return
								MutableRef.set(later, next)
								MutableRef.set(urgent, [...MutableRef.get(urgent), waiter])
							})
						}
						yield* Effect.onInterrupt(
							restore(Deferred.await(waiter)),
							Function.constant(
								Effect.sync(() => {
									const before = MutableRef.get(urgent).length + MutableRef.get(later).length
									const nextUrgent = Array.difference(MutableRef.get(urgent), [waiter])
									const nextLater = Array.difference(MutableRef.get(later), [waiter])
									MutableRef.set(urgent, nextUrgent)
									MutableRef.set(later, nextLater)
									// Woken right as the fiber was interrupted: hand the slot on so it never leaks.
									if (nextUrgent.length + nextLater.length === before) release()
								})
							)
						)
					}
					return yield* Effect.ensuring(restore(effect), Effect.sync(release))
				})
			)
	}
}

export function pageAspect(width: number, height: number) {
	return height <= 0 ? 0 : width / height
}

// A response that starts but never finishes won't give the reader a load or error event.
export function pageImage(aspects: Stream.Stream<number>) {
	return aspects.pipe(
		Stream.runHead,
		Effect.timeoutOrElse({duration: '90 seconds', orElse: Function.constant(Effect.succeedNone)}),
		Effect.map(Option.getOrElse(Function.constant(0)))
	)
}
