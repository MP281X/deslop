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
	Schema,
	Tuple,
	pipe
} from 'effect'

import {STATUS, countFormat} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'
import {listReducer} from '@deslop/runtime/shared/list'

import {
	ChapterEntry,
	ChapterKey,
	Manifest,
	NEVER,
	ProgressPoint,
	ReadingSave,
	byChapterNumber,
	keyOf,
	readingAt
} from './contract.ts'
import type {CatalogueEvent, ChapterList, ChapterNumber, ReadingChapter} from './contract.ts'

// Where reading a chapter stands, in the word and state each surface marks it with: the shelf on the web and the iPhone.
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

// The position after a turn and the turns to save, in order: passing into the next chapter finishes the one before it.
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
			const turns = [
				...pipe(
					Array.findFirst(state.strip, item => item.number === previous && item.number < chapter.number),
					Option.map(item => ({chapter: item, finish: true, page: Number.decrement(item.pages.length)})),
					Option.toArray
				),
				{chapter, finish: false, page: index - pair[1]}
			]
			return {index, next: {inView: Option.some(chapter.number), strip: state.strip}, turns}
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

export function savedPage(chapter: ReadingChapter, places: Places) {
	return pipe(
		readingAt(places, keyOf(chapter)),
		Option.map(Struct.get('page')),
		Option.getOrElse(Function.constant(0)),
		Number.clamp({maximum: Number.max(0, Number.decrement(chapter.pages.length)), minimum: 0})
	)
}

export type Places = typeof Places.Type
export const Places = Schema.HashMap(ChapterKey, ProgressPoint)

export function placesOf(points: readonly ProgressPoint[]) {
	return HashMap.fromIterable(Array.map(points, point => Tuple.make(point.key, point)))
}

// When a chapter was last read, which names the place it stands at.
export function readTime(places: Places, key: ChapterKey) {
	return pipe(places, HashMap.get(key), Option.match({onNone: Function.constant(NEVER), onSome: Struct.get('readAt')}))
}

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

export class SavedChapters extends Schema.Class<SavedChapters, {readonly brand: unique symbol}>('opm/SavedChapters')({
	catalogue: Schema.OptionFromOptionalKey(Catalogue),
	manifests: Schema.Array(Manifest),
	progress: Schema.OptionFromOptionalKey(Schema.Array(ProgressPoint)),
	unsent: Schema.Array(ReadingSave).pipe(
		Schema.withConstructorDefault(Effect.succeed([])),
		Schema.withDecodingDefaultTypeKey(Effect.succeed([]))
	),
	// When the server last changed this copy, as places read out of reach are saved in it too.
	updatedAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// A page turned to, or a chapter finished by reading on, over the place shown then. It waits here until its art has loaded.
export class PlannedTurn extends Schema.Class<PlannedTurn, {readonly brand: unique symbol}>('opm/PlannedTurn')({
	finish: Schema.Boolean,
	key: ChapterKey,
	over: Schema.DateTimeUtcFromMillis,
	page: Schema.Natural,
	pages: Schema.Natural
}) {}

// The saved copy of a chapter's page list.
export function savedManifest(saved: SavedChapters, key: ChapterKey) {
	return Array.findFirst(saved.manifests, manifest => Equal.equals(manifest.key, key))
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
