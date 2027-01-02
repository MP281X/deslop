import {
	Array,
	DateTime,
	Duration,
	Filter,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {STATUS, agoOf, countOf, withUnit} from '@deslop/components/format'
import type {TileBadgeOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {TileId} from '@deslop/components/wall'
import {Failure, NO_ACTIONS, actionFields, actionMessages, isShownDone} from '@deslop/runtime/client/actions'
import {paneRead} from '@deslop/runtime/client/pane'
import {placeFields} from '@deslop/runtime/client/workspace'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Notes, Page, Refused, ShareId, sameTile} from '#reads.ts'

import {NoteId, NotePage, NoteTile} from '#notes/contract.ts'
import {captureTarget} from '#notes/shared.ts'
import {sourceMark, titleOf} from '#tiles/shared.ts'
import type {SourceMark} from '#tiles/shared.ts'

const NOTHING = NotePage.make({note: '', shapes: {}})

const ReadPage = AsyncResult.Schema(Page)

export type Model = typeof Model.Type
export const Model = Schema.Struct({
	...actionFields(Action),
	...placeFields(WallRoute),
	// The save opened last: what it and those about it say stays drawn as it closes.
	last: Schema.Option(TileId),
	// The pictures the page could not draw, by their key: they stand aside until somebody comes back or the server does.
	lost: Schema.Array(Schema.String),
	notes: AsyncResult.Schema(Notes),
	// What the saves opened, and those a swipe from them, say.
	pages: Schema.Record(NoteId, ReadPage),
	refused: Schema.Array(Refused)
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...actionMessages(Action),
	Answered: {action: Action, failure: Schema.Option(Failure), saved: Schema.Option(NoteId)},
	// The bar over the wall: everything, or the saves of one tag.
	Choose: {kind: Schema.String},
	Close: {},
	Dropped: {link: Schema.String},
	Notes: {result: Model.fields.notes},
	Open: {tile: TileId},
	Page: {id: NoteId, result: ReadPage},
	PictureFailed: {key: Schema.String},
	Place: placeFields(WallRoute),
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	Wake: {}
})

export function initialModel(route: WallRoute): Model {
	return {
		...NO_ACTIONS,
		behind: [],
		last: route.search.tile,
		lost: [],
		notes: AsyncResult.initial(),
		pages: {},
		refused: [],
		route
	}
}

export function notesOf(notes: Model['notes']) {
	return Option.match(AsyncResult.value(notes), {onNone: Array.empty<NoteTile>, onSome: Struct.get('notes')})
}

// The tile of a share the phone still holds, apart from every note's.
function shareTile(share: {readonly id: string}) {
	return TileId.make(`share:${share.id}`)
}

// The note the open share has become, by the id it keeps.
export function landed(model: Model) {
	return pipe(
		notesOf(model.notes),
		Array.findFirst(note => Option.contains(model.route.search.tile, shareTile(note))),
		Option.map(note => TileId.make(note.id))
	)
}

// The tile an action is about.
export function actedTile(action: Action) {
	return Action.match(action, {
		Capture: shareTile,
		Delete: input => TileId.make(input.id),
		Discard: shareTile,
		Retry: input => TileId.make(input.id)
	})
}

// What failed, by the name of the save it was asked of.
export function failedTitle(model: Pick<Model, 'notes'>, action: Action) {
	const name = pipe(
		notesOf(model.notes),
		Array.findFirst(note => note.id === action.id),
		Option.match({onNone: Function.constant('this save'), onSome: Struct.get('title')})
	)
	return Action.match(action, {
		Capture: Function.constant('Couldn’t save the link'),
		Delete: () => `Couldn’t delete ${name}`,
		Discard: () => `Couldn’t delete ${name}`,
		Retry: () => `Couldn’t read ${name} again`
	})
}

// Whether what was asked is not yet in what Stash or the phone's queue last said.
export function isAwaited(from: Model, item: Model['shown'][number]) {
	const listed = Array.some(notesOf(from.notes), note => note.id === item.action.id)
	return Action.match(item.action, {
		Capture: () => !listed,
		Delete: () => listed,
		Discard: action => Array.some(from.refused, share => share.id === action.id),
		// A list from before Stash took it still says why it failed; one after may say the same again.
		Retry: () =>
			!item.answered && Array.some(notesOf(from.notes), note => note.id === item.action.id && NoteTile.isStuck(note))
	})
}

// A share keeps its id as a note, so it goes as both.
function isDeleted(model: Model, id: string) {
	return isShownDone(model, action => Action.isAnyOf(['Delete', 'Discard'])(action) && action.id === id)
}

// How long a save has been stuck, in its largest whole unit: short on its badge, in words where it is spoken.
export function stuckFor(since: DateTime.Utc, now: DateTime.Utc) {
	const minutes = Number.max(1, Math.floor(Duration.toMinutes(DateTime.distance(since, now))))
	const hours = Math.floor(minutes / 60)
	if (hours < 1) return {label: withUnit(minutes, 'min'), spoken: `${countOf(minutes, 'minute', 'minutes')} stuck`}
	if (hours < 48) return {label: withUnit(hours, 'h'), spoken: `${countOf(hours, 'hour', 'hours')} stuck`}
	const days = Math.floor(hours / 24)
	return {label: withUnit(days, 'd'), spoken: `${countOf(days, 'day', 'days')} stuck`}
}

export type SaveInput = {
	// The delete its trash asks for; a share on its way to Stash has none, as it could still land.
	readonly deletes: Option.Option<Action>
	// Its site's own icon, by its key.
	readonly icon: Option.Option<string>
	readonly id: TileId
	// The post itself, where it was shared from.
	readonly link: Option.Option<string>
	readonly mark: SourceMark
	readonly picture: Option.Option<string>
	// All of its pictures, for the viewer, which opens on the tile's own.
	readonly pictures: readonly string[]
	readonly reason: Option.Option<string>
	// Reads it again, where only its owner can ask.
	readonly retries: Option.Option<Action>
	readonly savedAt: DateTime.Utc
	// Width over height of the tile's own picture, upright.
	readonly shape: Option.Option<number>
	// What is under way with it.
	readonly state: Option.Option<string>
	// How long it has been stuck, where it is.
	readonly stuck: Option.Option<ReturnType<typeof stuckFor>>
	readonly summary: string
	readonly tags: readonly string[]
	readonly title: string
}

// A save as each surface draws it: a note, or a share the phone still holds.
export type Save = SaveInput & {
	// Small on its tile: how long it has been stuck, else what is under way with it.
	readonly badge: Option.Option<TileBadgeOptions>
	readonly opens: number
	readonly spoken: string
}

// What a native viewer asks, and of which save.
export class Asked extends Schema.Class<Asked, {readonly brand: unique symbol}>('stash/Asked')({
	act: Schema.Literals(['delete', 'retry']),
	id: TileId
}) {}

export function askedAction(saves: readonly Save[], asked: Asked) {
	return pipe(
		saves,
		Array.findFirst(save => save.id === asked.id),
		Option.flatMap(save => (asked.act === 'delete' ? save.deletes : save.retries))
	)
}

// Where an opened save is from and how long ago it was saved, and what is under way with it. A site with its own logo needs no name beside it.
export function originOf(save: Save, now: DateTime.Utc) {
	return Array.join(
		[
			...Option.toArray(Option.liftPredicate(save.mark.label, () => Option.isNone(save.icon))),
			agoOf(save.savedAt, now),
			...Option.toArray(save.state)
		],
		' · '
	)
}

// The note a save is, unless the phone still holds it.
export function noteOf(save: Pick<SaveInput, 'id'>) {
	return Schema.decodeOption(NoteId)(save.id)
}

// The save opened last and those a swipe or two from it, as the viewer shows them.
export function windowOf(saves: readonly Save[], model: Model) {
	return pipe(
		model.last,
		Option.flatMap(id => Array.findFirstIndex(saves, save => save.id === id)),
		Option.match({onNone: Array.empty<Save>, onSome: at => pipe(saves, Array.take(at + 3), Array.drop(at - 2))})
	)
}

export function nearOf(saves: readonly Save[], model: Model, now: DateTime.Utc) {
	return Array.map(windowOf(saves, model), save => {
		const icon = Option.filter(save.icon, key => !Array.contains(model.lost, key))
		// A share the phone still holds says nothing yet.
		const read = Option.match(noteOf(save), {
			onNone: () => AsyncResult.success(NOTHING),
			onSome: id => model.pages[id] ?? AsyncResult.initial()
		})
		return {
			...save,
			icon,
			origin: originOf({...save, icon}, now),
			page: Option.getOrElse(AsyncResult.value(read), Function.constant(NOTHING)),
			// One that is stuck or waits says why, which is all there is to read of it.
			read:
				Option.isSome(save.reason) && Option.isNone(AsyncResult.value(read))
					? READY
					: paneRead([read], {app: 'Stash', noun: 'the save'}),
			site: Option.isSome(icon) ? save.mark.label : undefined
		}
	})
}

function saveOf(input: SaveInput) {
	return {
		...input,
		badge: Option.match(input.stuck, {
			onNone: () => Option.map(input.state, label => ({label})),
			onSome: stuck => Option.some({label: stuck.label, symbol: 'exclamationmark.triangle', tone: 'error'})
		}),
		opens: pipe(
			input.pictures,
			Array.findFirstIndex(picture => Option.contains(input.picture, picture)),
			Option.getOrElse(Function.constant(0))
		),
		spoken: pipe(
			Option.map(input.stuck, Struct.get('spoken')),
			Option.orElse(() => input.state),
			Option.match({onNone: () => input.title, onSome: words => `${input.title}, ${words}`})
		)
	} satisfies Save
}

type CachedSave<A> = {readonly from: A; readonly now: DateTime.Utc; readonly save: Save}

type SaveCache<A> = {
	readonly isSame: (one: A, other: A) => boolean
	readonly map: MutableHashMap.MutableHashMap<string, CachedSave<A>>
}

// A save is worked out again only when it changes, or as a stuck one's hours go by, so a new list or a clock tick redraws no other tile.
const savedNotes: SaveCache<NoteTile> = {isSame: sameTile, map: MutableHashMap.empty<string, CachedSave<NoteTile>>()}
const savedShares: SaveCache<Refused> = {
	isSame: Schema.toEquivalence(Refused),
	map: MutableHashMap.empty<string, CachedSave<Refused>>()
}

function kept<A extends {readonly id: string}>(cache: SaveCache<A>, from: A, now: DateTime.Utc, make: () => Save) {
	return pipe(
		MutableHashMap.get(cache.map, from.id),
		Option.filter(
			known =>
				(known.from === from || cache.isSame(known.from, from)) &&
				(known.now === now || Option.isNone(known.save.stuck))
		),
		Option.map(Struct.get('save')),
		Option.getOrElse(() => {
			const save = make()
			MutableHashMap.set(cache.map, from.id, {from, now, save})
			return save
		})
	)
}

// Everything saved, with what was asked of it shown as done: what is stuck first, then the shares on their way, a link dropped among them, then the notes, newest first.
function listSaves(model: Model, now: DateTime.Utc) {
	const notes = pipe(
		notesOf(model.notes),
		Array.filter(note => !isDeleted(model, note.id)),
		Array.map(note =>
			isShownDone(model, action => Action.isAnyOf(['Retry'])(action) && action.id === note.id)
				? NoteTile.make(Struct.assign(note, {reason: Option.none(), status: 'organizing' as const}))
				: note
		)
	)
	const shares = pipe(
		// One the list has shown is a note, or was one deleted since.
		Array.filter(model.shown, item => !item.seen),
		Array.map(Struct.get('action')),
		Array.filter(Action.isAnyOf(['Capture'])),
		Array.map(action =>
			Refused.make({
				id: ShareId.make(action.id),
				queuedAt: action.at,
				refusal: Option.none(),
				sending: Option.some('true'),
				text: action.link
			})
		),
		Array.appendAll(Array.filter(model.refused, share => !isDeleted(model, share.id)))
	)
	// No title stays behind once its save is gone, or all are after a sign-out.
	const noteIds = Record.fromIterableWith(notes, note => Tuple.make<[string, boolean]>(note.id, true))
	const shareIds = Record.fromIterableWith(shares, share => Tuple.make<[string, boolean]>(share.id, true))
	for (const id of Array.fromIterable(MutableHashMap.keys(savedNotes.map))) {
		if (!Record.has(noteIds, id)) MutableHashMap.remove(savedNotes.map, id)
	}
	for (const id of Array.fromIterable(MutableHashMap.keys(savedShares.map))) {
		if (!Record.has(shareIds, id)) MutableHashMap.remove(savedShares.map, id)
	}
	const [stuck, fine] = Array.partition(
		[
			...pipe(
				shares,
				// One Stash has taken by now is a note already, by the same id.
				Array.filter(share => !Record.has(noteIds, share.id)),
				Array.sortWith(Struct.get('queuedAt'), Order.flip(DateTime.Order)),
				Array.map(share =>
					kept(savedShares, share, now, () => {
						const id = shareTile(share)
						const link = Option.fromUndefinedOr(captureTarget(share.text))
						const title = titleOf({
							file: Option.none(),
							openUrl: Option.none(),
							// Whole characters: half an emoji is no JSON to Swift, which would drop the whole wall.
							title: pipe(Array.fromIterable(share.text), Array.take(200), Array.join('')),
							url: link
						})
						const refused = Option.isSome(share.refusal)
						return saveOf({
							deletes: Option.liftPredicate(Action.cases.Discard.make({id: share.id}), () =>
								Option.isNone(share.sending)
							),
							icon: Option.none(),
							id,
							link,
							mark: sourceMark(link, {photo: share.text === 'Photo'}),
							picture: Option.none(),
							pictures: [],
							reason: share.refusal,
							retries: Option.none(),
							savedAt: share.queuedAt,
							shape: Option.none(),
							state: Option.liftPredicate(Option.isSome(share.sending) ? 'Sending' : 'Not sent', () => !refused),
							stuck: Option.liftPredicate(stuckFor(share.queuedAt, now), () => refused),
							summary: '',
							tags: [],
							title
						})
					})
				)
			),
			...Array.map(notes, note =>
				kept(savedNotes, note, now, () => {
					const id = TileId.make(note.id)
					const failed = NoteTile.isStuck(note)
					return saveOf({
						deletes: Option.some(Action.cases.Delete.make({id: note.id})),
						icon: note.icon,
						id,
						link: note.link,
						mark: sourceMark(note.link, {photo: note.photo}),
						picture: note.picture,
						// The viewer turns through them by their place in the note: each has the address of the tile's own but for that place.
						pictures: Option.match(note.picture, {
							onNone: Array.empty<string>,
							onSome: own =>
								Array.map(Array.range(1, Number.max(1, note.pictures)), place =>
									String.replace(own, /\/pictures\/\d+/u, `/pictures/${Number.decrement(place)}`)
								)
						}),
						reason: note.reason,
						retries: Option.liftPredicate(Action.cases.Retry.make({id: note.id}), () => failed),
						savedAt: note.createdAt,
						shape: note.shape,
						// One with a reason waits for something, such as an AI key.
						state: Option.liftPredicate(
							Option.isSome(note.reason) ? STATUS.waiting : STATUS.reading,
							() => note.status !== 'ready' && !failed
						),
						stuck: Option.liftPredicate(stuckFor(note.createdAt, now), () => failed),
						summary: note.summary,
						tags: note.tags,
						title: note.title
					})
				})
			)
		],
		Filter.fromPredicate(save => Option.isSome(save.stuck))
	)
	return [...stuck, ...fine]
}

const listed = MutableRef.make<{
	readonly notes: readonly NoteTile[]
	readonly refused: readonly Refused[]
	readonly saves: readonly Save[]
	readonly shown: Model['shown']
	readonly stuck: readonly Save[]
}>({notes: [], refused: [], saves: [], shown: [], stuck: []})

// Worked out again only when one of them, what was asked of them or a stuck save's displayed age changes, not on a socket reconnect or every clock tick.
export function savesOf(model: Model, now: DateTime.Utc) {
	const notes = notesOf(model.notes)
	const last = MutableRef.get(listed)
	if (
		notes === last.notes &&
		model.shown === last.shown &&
		model.refused === last.refused &&
		Array.every(last.stuck, save =>
			Option.exists(save.stuck, shown => shown.label === stuckFor(save.savedAt, now).label)
		)
	) {
		return last.saves
	}
	const next = listSaves(model, now)
	return MutableRef.setAndGet(listed, {
		notes,
		refused: model.refused,
		saves: next,
		shown: model.shown,
		stuck: Array.filter(next, save => Option.isSome(save.stuck))
	}).saves
}

// The first in the wall's bar, in place of a tag.
export const EVERYTHING = {id: 'everything', label: 'Everything', symbol: 'square.grid.2x2'} as const

// What the bar offers, once the saves are known: everything, then each tag by its icon. The words are for a screen reader.
export function kindsOf(notes: Model['notes']) {
	return pipe(
		AsyncResult.value(notes),
		Option.toArray,
		Array.flatMap(list => [
			EVERYTHING,
			...Array.map(list.tags, tag => ({id: tag.name, label: tag.name, symbol: tag.symbol}))
		])
	)
}

// The one the wall shows, as its address says; everything where there is no such tag.
export function kindOf(model: Model) {
	return pipe(
		kindsOf(model.notes),
		Array.findFirst(kind => Option.contains(model.route.search.tag, kind.id)),
		Option.getOrElse(Function.constant(EVERYTHING)),
		Struct.get('id')
	)
}

// The address's part that shows it.
export function kindSearch(kind: string) {
	return {tag: Option.liftPredicate(kind, id => id !== EVERYTHING.id)}
}

export function kindPath(kind: string) {
	return WallRoute.print(WallRoute.Home({search: {...kindSearch(kind), tile: Option.none()}}))
}

// A save's own address, independent of the tag it was opened from.
export function savePath(save: Save) {
	return WallRoute.print(WallRoute.Home({search: {tile: Option.some(save.id)}}))
}

// The list drawn last, handed on while it holds the same saves, so nothing is drawn from it twice.
const drawn = MutableRef.make<readonly Save[]>([])

// The saves of that kind, and the one open over them whatever its tags have become.
export function shownOf(model: Model, now: DateTime.Utc) {
	const kind = kindOf(model)
	const all = savesOf(model, now)
	if (kind === EVERYTHING.id) return all
	const found = Array.filter(
		all,
		save => Array.contains(save.tags, kind) || Option.contains(model.route.search.tile, save.id)
	)
	const before = MutableRef.get(drawn)
	return before.length === found.length && Array.every(found, (save, at) => save === before[at])
		? before
		: MutableRef.setAndGet(drawn, found)
}

// Whether the open share is neither on its way nor a note: Stash had its link before, and kept that one.
export function isShareGone(model: Model, now: DateTime.Utc) {
	const all = shownOf(model, now)
	return (
		Option.isSome(AsyncResult.value(model.notes)) &&
		Option.exists(
			model.route.search.tile,
			id => String.startsWith(id, 'share:') && !Array.some(all, save => save.id === id)
		)
	)
}

// A save's own picture, small as a tile draws it.
export function wallPicture(key: string) {
	return `${key}&size=wall`
}

// What the page holds.
export const SAVES = {label: 'Saves', symbol: 'photo'} as const
