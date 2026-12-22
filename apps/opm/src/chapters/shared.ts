import {
	Effect,
	Predicate,
	Struct,
	Context,
	Array,
	Equal,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	Result,
	Schema,
	pipe
} from 'effect'

import {STATUS, countFormat} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'
import {listReducer} from '@deslop/runtime/shared/list'

import {
	ReadingChapter,
	ChapterEntry,
	ChapterKey,
	Manifest,
	ProgressPoint,
	ProgressVersion,
	ReadingIntent,
	ReadingSave,
	Position,
	byChapterNumber,
	keyOf,
	readingAt
} from './contract.ts'
import type {CatalogueEvent, ChapterList, ChapterNumber, ProgressEvent} from './contract.ts'

// Where reading a chapter stands, in the word and state each surface marks it with: the shelf on the web and the iPhone, and the latest chapters in an MCP view.
export const CHAPTER_STATES = {
	new: {label: STATUS.new, state: 'new'},
	read: {label: 'Read', state: 'healthy'},
	reading: {label: STATUS.reading, state: 'progress'},
	unread: {label: 'Unread', state: 'inactive'}
} as const satisfies Record<string, {readonly label: string; readonly state: State}>

// How far into a chapter, counting pages from one: "Page 3 of 20", or a spread's "Page 3–4 of 20".
export function pageLine(page: number, pages: number, last: number = page) {
	return `Page ${last > page ? `${countFormat.format(page)}–${countFormat.format(last)}` : countFormat.format(page)} of ${countFormat.format(pages)}`
}

// Whether the reader is wide enough to lay two pages side by side, like a book.
export function bookOf(size: {height: number; width: number}) {
	return size.width >= 700 && size.height > 0 && size.width > size.height
}

// The chapters the reader shows and the chapter in view. Once opened, the strip only grows at its end, so revisions and filled gaps cannot move existing pages.
export type ReaderState = {inView: Option.Option<ChapterNumber>; strip: ChapterList}

// The position after a turn and the intents to save, in order: passing into the next chapter finishes the one before it, and the server decides what each intent commits.
export function turnPage(
	state: ReaderState,
	turn: {opened: ChapterNumber; pages: Array.NonEmptyReadonlyArray<number>}
) {
	const first = Array.headNonEmpty(turn.pages)
	const last = Array.lastNonEmpty(turn.pages)
	return pipe(
		Array.zip(
			state.strip,
			Array.scan(state.strip, 0, (total, chapter) => total + chapter.pages.length)
		),
		Array.findFirst(pair => first < pair[1] + pair[0].pages.length),
		Option.map(pair => {
			const chapter = pair[0]
			// A spread that ends the chapter saves its left page, the last one, so the server finishes the chapter.
			const index = last === Number.decrement(pair[1] + chapter.pages.length) ? last : first
			const previous = Option.getOrElse(state.inView, () => turn.opened)
			const saves: ReadingSave[] = [
				...pipe(
					state.strip,
					Array.findFirst(item => item.number === previous && item.number < chapter.number),
					Option.map(item =>
						ReadingSave.make({base: item.base, intent: ReadingIntent.cases.Finish.make({chapter: keyOf(item)})})
					),
					Option.toArray
				),
				ReadingSave.make({
					base: chapter.base,
					intent: ReadingIntent.cases.Turn.make({chapter: keyOf(chapter), page: index - pair[1]})
				})
			]
			return {index, next: {inView: Option.some(chapter.number), strip: state.strip}, saves}
		})
	)
}

// A cover or a wide page stands alone. Every other turn pairs the right page with the following left page.
export function turnsOf(chapters: ChapterList, options: {readonly spread: boolean}, wide: HashSet.HashSet<string>) {
	const [, groups] = Array.mapAccum(chapters, 0, (offset, chapter) => {
		const [, turns] = Array.mapAccum(chapter.pages, false, (paired, right, page) => {
			const index = offset + page
			if (paired) return [false, Array.empty<number>()]
			const left = chapter.pages[Number.increment(page)]
			if (
				options.spread &&
				page > 0 &&
				Predicate.isNotUndefined(left) &&
				!HashSet.has(wide, right) &&
				!HashSet.has(wide, left)
			) {
				return [true, [index, Number.increment(index)]]
			}
			return [false, [index]]
		})
		return [offset + chapter.pages.length, Array.filter(turns, Array.isArrayNonEmpty)]
	})
	return Array.flatten(groups)
}

export function savedPage(chapter: ChapterList[number]) {
	return pipe(
		chapter.reading,
		Option.map(Struct.get('page')),
		Option.getOrElse(Function.constant(0)),
		Number.clamp({maximum: Number.max(0, Number.decrement(chapter.pages.length)), minimum: 0})
	)
}

export class Progress extends Schema.Class<Progress, {readonly brand: unique symbol}>('opm/Progress')({
	...ProgressVersion.fields,
	// Whether it was read by an app that keeps when each chapter was read. A copy saved before that is read whole once more, as the server names it by the same version.
	dated: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(true)),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false))
	),
	positions: Schema.HashMap(ChapterKey, ProgressPoint)
}) {}

// Folds a change into the chapters, newest first, on the server and on every reader of its list.
export const reduceChapters = listReducer<ChapterEntry, ChapterKey>(
	Order.flip(byChapterNumber),
	keyOf,
	Order.Struct({series: Order.String})
)

// The chapters a reader holds, and the revision the server names that list by.
export class Catalogue extends Schema.Class<Catalogue, {readonly brand: unique symbol}>('opm/Catalogue')({
	entries: Schema.Array(ChapterEntry),
	revision: Schema.String
}) {}

// An event that leads to the revision already held keeps the list itself, so nothing drawn from it is drawn again.
export function catalogueWith(previous: Catalogue, event: CatalogueEvent) {
	if (!event.reset && event.revision === previous.revision) return previous
	return Catalogue.make({entries: reduceChapters(previous.entries, event), revision: event.revision})
}

// A place with when it was read; none in a copy saved before that was noted.
export class TimedPosition extends Schema.Class<TimedPosition, {readonly brand: unique symbol}>('opm/TimedPosition')({
	...Position.fields,
	readAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// The place an iPhone reached in a chapter that the server has not acknowledged, one for each chapter.
export class Unsent extends Schema.Class<Unsent, {readonly brand: unique symbol}>('opm/Unsent')({
	// The version it was read over, and the place the server held there.
	base: ProgressVersion,
	key: ChapterKey,
	position: TimedPosition,
	seen: Schema.OptionFromOptionalKey(TimedPosition),
	// The places sent without an answer: the server may stand at any of them.
	sent: Schema.Array(TimedPosition)
}) {}

export class SavedChapters extends Schema.Class<SavedChapters, {readonly brand: unique symbol}>('opm/SavedChapters')({
	catalogue: Schema.OptionFromOptionalKey(Catalogue),
	manifests: Schema.Array(Manifest),
	progress: Schema.OptionFromOptionalKey(Schema.toCodecJson(Progress)),
	unsent: Schema.Array(Unsent).pipe(
		Schema.withConstructorDefault(Effect.succeed([])),
		Schema.withDecodingDefaultTypeKey(Effect.succeed([]))
	),
	// When the server last changed this copy, as places read out of reach are saved in it too.
	updatedAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// Where a save stands. Only a save on its way or acknowledged shows as progress; a failed or outdated one stays, unsent, until a later intent for its chapter replaces it or the committed place already agrees with it.
export type PlaceState = typeof PlaceState.Type
export const PlaceState = Schema.TaggedUnion({
	Failed: {problem: Schema.String},
	Saved: {at: ProgressVersion},
	Saving: {},
	Stale: {problem: Schema.String}
})

export class Place extends Schema.Class<Place, {readonly brand: unique symbol}>('opm/Place')({
	...ReadingSave.fields,
	// The chapter's page count when the intent was made, so the place it asks for can be shown before the server answers.
	pages: Schema.Natural,
	readerVisit: Schema.Natural,
	sequence: Schema.Natural,
	state: PlaceState
}) {}

// A save as the reader plans it: the intent, its witness and the chapter's page count.
export class PlannedSave extends Schema.Class<PlannedSave, {readonly brand: unique symbol}>('opm/PlannedSave')({
	...ReadingSave.fields,
	pages: Schema.Natural,
	// The place the server held at that witness.
	seen: Schema.OptionFromOptionalKey(Position)
}) {}

// The saved copy of a chapter's page list, at the place the saved progress holds for it.
export function savedManifest(saved: SavedChapters, key: ChapterKey) {
	return pipe(
		saved.manifests,
		Array.findFirst(manifest => Equal.equals(manifest.key, key)),
		Option.map(manifest => {
			const progress = Option.getOrUndefined(saved.progress)
			if (!Manifest.isAnyOf(['Selected'])(manifest) || Predicate.isUndefined(progress)) return manifest
			// The two are saved apart, so the page list can hold a later place than the progress does.
			if (manifest.chapter.base.epoch === progress.epoch && manifest.chapter.base.version > progress.version) {
				return manifest
			}
			return {
				...manifest,
				// A chapter without a place there is unread, whatever its page list was saved with.
				chapter: ReadingChapter.make(Struct.assign(manifest.chapter, {reading: readingAt(progress.positions, key)}))
			}
		})
	)
}

// What is kept of a copy too large to save: every chapter without its cover, under a revision no server names, so the next connection brings the covers back.
export function withoutCovers(saved: SavedChapters) {
	return SavedChapters.make(
		Struct.assign(saved, {
			catalogue: Option.map(saved.catalogue, catalogue =>
				Catalogue.make({
					entries: Array.map(catalogue.entries, entry =>
						ChapterEntry.make(Struct.assign(entry, {cover: Option.none<string>()}))
					),
					revision: 'without covers'
				})
			)
		})
	)
}

export type Places = typeof Places.Type
export const Places = Schema.HashMap(ChapterKey, Place)

export function progressWith(previous: Progress, event: ProgressEvent): Progress {
	if (!event.reset && event.version === previous.version) return previous
	return Progress.make({
		epoch: event.epoch,
		positions: Array.reduce(event.upserted, event.reset ? HashMap.empty() : previous.positions, (positions, point) =>
			HashMap.set(positions, point.key, point)
		),
		version: event.version
	})
}

export function baseOf(progress: Progress, key: ChapterKey): ProgressVersion {
	return ProgressVersion.make({
		epoch: progress.epoch,
		version: pipe(
			progress.positions,
			HashMap.get(key),
			Option.match({onNone: Function.constant(0), onSome: point => point.version})
		)
	})
}

// What a place would commit over the given position, when its chapter still has the page.
function intended(place: Place, committed: Option.Option<Position>) {
	return Result.getSuccess(Position.commit(place.intent, place.pages, committed))
}

export function isPending(place: Place) {
	return PlaceState.isAnyOf(['Saving', 'Saved'])(place.state)
}

export function problemOf(place: Place) {
	return PlaceState.match(place.state, {
		Failed: failed => Option.some(failed.problem),
		Saved: () => Option.none(),
		Saving: () => Option.none(),
		Stale: stale => Option.some(stale.problem)
	})
}

// What a chapter shows: the place a pending save asks for, else the committed one. A failed save never shows as progress.
export function shownReading(place: Option.Option<Place>, committed: Option.Option<Position>) {
	return pipe(
		place,
		Option.filter(isPending),
		Option.flatMap(found => intended(found, committed)),
		Option.getOrElse(() => committed)
	)
}

function satisfied(place: Place, progress: Progress) {
	const committed = readingAt(progress.positions, place.intent.chapter)
	return Option.exists(intended(place, committed), next => Equal.equals(next, committed))
}

// A saved place leaves once the stream reached its commit; a failed one once the committed place already agrees with it, even under a new epoch.
export function pendingPlaces(places: Places, progress: Option.Option<Progress>) {
	return Option.match(progress, {
		onNone: () => places,
		onSome: saved =>
			HashMap.filter(places, place =>
				PlaceState.match(place.state, {
					Failed: () => !satisfied(place, saved),
					Saved: done => done.at.epoch === saved.epoch && saved.version < done.at.version,
					Saving: Function.constTrue,
					Stale: () => !satisfied(place, saved)
				})
			)
	})
}

// Settles only the save that is still the chapter's latest.
export function settlePlace(places: Places, key: ChapterKey, sequence: number, state: PlaceState) {
	return HashMap.modify(places, key, place =>
		place.sequence === sequence ? Place.make(Struct.assign(place, {state})) : place
	)
}

// A fresh gesture is decided against the latest committed version. Its witness then stays fixed while art loads and the write waits.
export function basedTurn(
	save: Schema.Struct.Type<typeof ReadingSave.fields>,
	chapter: ReadingChapter,
	latest: Option.Option<Progress>
) {
	const planned = {intent: save.intent, pages: chapter.pages.length}
	return Option.match(latest, {
		onNone: () => PlannedSave.make({...planned, base: save.base, seen: chapter.reading}),
		onSome: progress => {
			const base = baseOf(progress, save.intent.chapter)
			if (progress.epoch === save.base.epoch && base.version <= save.base.version) {
				return PlannedSave.make({...planned, base: save.base, seen: chapter.reading})
			}
			return PlannedSave.make({...planned, base, seen: readingAt(progress.positions, save.intent.chapter)})
		}
	})
}

// A late manifest can carry older progress, but nothing can move art that is already open.
export function openedPlace(chapter: ReadingChapter, places: Places, progress: Option.Option<Progress>) {
	const key = keyOf(chapter)
	const epoch = chapter.base.epoch
	const shown = pipe(
		progress,
		Option.filter(saved => saved.epoch === epoch),
		Option.flatMap(saved => HashMap.get(saved.positions, key)),
		Option.filter(canonical => canonical.version > chapter.base.version),
		Option.match({
			onNone: Function.constant(chapter),
			onSome: canonical =>
				ReadingChapter.make(
					Struct.assign(chapter, {
						base: ProgressVersion.make({epoch, version: canonical.version}),
						reading: canonical.reading
					})
				)
		})
	)

	// The reader resumes where its own unsent or failed turn left it; a mark or an outdated turn does not move it.
	return pipe(
		HashMap.get(places, key),
		Option.filter(
			place =>
				!ReadingIntent.isAnyOf(['Mark'])(place.intent) &&
				!PlaceState.isAnyOf(['Stale'])(place.state) &&
				place.base.epoch === epoch &&
				place.base.version >= shown.base.version
		),
		Option.flatMap(place => intended(place, shown.reading)),
		Option.match({
			onNone: Function.constant(shown),
			onSome: reading => ReadingChapter.make(Struct.assign(shown, {reading}))
		})
	)
}
export type PageAddress = {readonly chapter: ChapterKey; readonly page: number; readonly src: string}

export class PageDevice extends Context.Service<
	PageDevice,
	{
		readonly decoded: (uri: string, options: {readonly success: boolean}) => Effect.Effect<void, PageDeviceError>
		readonly manifest: (manifest: Manifest) => Effect.Effect<void, PageDeviceError>
		readonly stage: (id: number) => {
			readonly open: (page: PageAddress) => Effect.Effect<string, PageDeviceError>
			readonly remove: () => void
		}
	}
>()('@deslop/opm/chapters/shared/PageDevice') {}

export class PageDeviceError extends Schema.TaggedError<PageDeviceError, {readonly brand: unique symbol}>()(
	'PageDeviceError',
	{cause: Schema.Defect(), network: Schema.Boolean}
) {}
