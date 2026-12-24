import {
	Array,
	Cause,
	DateTime,
	Duration,
	Filter,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, UiSchema} from 'effect/ui'
import type {Component} from 'effect/ui'

import {DELETE} from '@deslop/components/components'
import {STATUS} from '@deslop/components/format'
import {sections} from '@deslop/components/sections'
import {HOURS, Hour, Tile, TileId} from '@deslop/components/wall'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {WallRoute, tilePath} from '@deslop/runtime/shared/wall'

import {Action, Fetched, LoadPictures, Refused} from '#reads.ts'
import type {Run} from '#reads.ts'

import {NoteId, NoteTile, NotesError} from '#notes/contract.ts'
import {CaptureOffer, DroppedItem, captureTarget} from '#notes/shared.ts'
import {sourceMark, titleOf} from '#tiles/shared.ts'
import type {SourceMark} from '#tiles/shared.ts'

export type ReadNotes = typeof ReadNotes.Type
export const ReadNotes = AsyncResult.Schema({
	error: Schema.Union([
		AuthError,
		NotesError,
		RpcClientError.RpcClientError,
		Schema.declare(Cause.isNoSuchElementError)
	]),
	success: Schema.Array(NoteTile)
})

export type Thumbnail = typeof Thumbnail.Type
export const Thumbnail = Schema.Union([Schema.Literal('failed'), Schema.Struct({file: Schema.String})])

// What a tile stands for: a note, or a share the phone still holds.
export type Saved = typeof Saved.Type
export const Saved = Schema.Union([NoteTile, Refused])

// A write on a save, and the save as it stood when asked: its tile waits, dimmed, until it changes or the write fails; one being deleted waits until it is gone.
export class Waiting extends Schema.Class<Waiting, {readonly brand: unique symbol}>('stash/Waiting')({
	before: Schema.Option(Saved),
	deletes: Schema.Boolean,
	id: TileId
}) {}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an effect/ui Model, whose evolve updates drop a class prototype
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	// The delete waiting for its question to be answered.
	asking: Schema.Option(Action),
	// A save opened from the wall leaves it behind for Back; one opened by an alert has none.
	hasListBehind: Schema.Boolean,
	notes: ReadNotes,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	route: WallRoute,
	savedSignOut: Schema.Boolean,
	// The pictures this device keeps, by their key, as local files: the iPhone draws them offline and never sends its session to fetch them while drawing.
	thumbnails: Schema.Record(Schema.String, Thumbnail),
	waiting: Schema.Array(Waiting),
	// Each ended write, for its haptic.
	writes: Schema.Struct({count: Schema.Int, feedback: Schema.Literals(['error', 'success'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	// Asks before a save is deleted.
	Ask: {action: Action},
	Close: {},
	// The question answered with Delete.
	Confirm: {},
	DismissProblem: {},
	DismissQuestion: {},
	DropRead: {input: Schema.OptionFromOptional(DroppedItem), problem: Schema.OptionFromOptional(Schema.String)},
	Dropped: {offer: CaptureOffer},
	// The pictures of the tiles on screen, asked for together.
	LoadPictures: {keys: Schema.Array(Schema.String)},
	Notes: {result: Model.fields.notes},
	Open: {tile: TileId},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	RetryPictures: {},
	Route: {route: WallRoute},
	Run: {action: Action},
	SavedSignOut: {value: Schema.Boolean},
	Settled: {action: Action, problem: Schema.OptionFromUndefinedOr(Schema.String), saved: Schema.Option(NoteId)},
	// Pictures that arrived, or could not be kept or drawn, since the last ones.
	Thumbnails: {fetched: Schema.Array(Fetched)},
	Wake: {}
})

export type Step = Component.Step<Model, Message, never, LoadPictures | Run>

export function initialModel(route: WallRoute): Model {
	return {
		account: AsyncResult.initial(),
		asking: Option.none(),
		hasListBehind: false,
		notes: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		route,
		savedSignOut: false,
		thumbnails: {},
		waiting: [],
		writes: {count: 0, feedback: 'success'}
	}
}

// Writes and drops need the account admitted, not a saved copy of it.
export function admittedToStash(account: Model['account']) {
	return Option.isSome(AsyncResult.value(account)) && !(AsyncResult.isFailure(account) && isDeniedCause(account.cause))
}

export function notesOf(notes: Model['notes']) {
	return Option.getOrElse(AsyncResult.value(notes), Array.empty<NoteTile>)
}

// The tile of a share the phone still holds, apart from every note's.
function shareTile(share: Refused) {
	return TileId.make(`share:${share.id}`)
}

// The tile an action waits on; saving a new post waits on none.
export function actedTile(action: Action) {
	return Action.match(action, {
		Capture: () => Option.none<TileId>(),
		Delete: input => Option.some(TileId.make(input.id)),
		Discard: input => Option.some(TileId.make(`share:${input.id}`)),
		Retry: input => Option.some(TileId.make(input.id))
	})
}

function isDelete(action: Action) {
	return Action.isAnyOf(['Delete', 'Discard'])(action)
}

// What was read last: the notes, and the shares the phone still holds.
export type Read = {readonly notes: ReadNotes; readonly refused: readonly Refused[]}

function savedNow(read: Read, id: TileId) {
	return pipe(
		notesOf(read.notes),
		Array.findFirst(note => TileId.make(note.id) === id),
		Option.orElse(() => Array.findFirst(read.refused, share => shareTile(share) === id))
	)
}

// A write sent: its tile waits from now. One already waiting takes no second write, but for the delete of one being read again.
export function begin(model: Model, action: Action): Option.Option<Model> {
	return Option.match(actedTile(action), {
		onNone: () => Option.some(model),
		onSome: id => {
			const deletes = isDelete(action)
			if (Array.some(model.waiting, found => found.id === id && (found.deletes || !deletes))) return Option.none()
			return Option.some({
				...model,
				waiting: [
					...Array.filter(model.waiting, found => found.id !== id),
					Waiting.make({before: savedNow(model, id), deletes, id})
				]
			})
		}
	})
}

// Saves read again: one that went stops waiting, and so does one that came anew, even just as it was, as after a try that failed the same way.
export function landed(model: Model, read: Read): Model {
	return {
		...model,
		...read,
		waiting: Array.filter(model.waiting, found =>
			Option.exists(
				savedNow(read, found.id),
				save => found.deletes || Option.exists(found.before, before => before === save)
			)
		)
	}
}

// A write answered: a failure says why and wakes its tile, unless a delete asked since still waits.
export function settle(model: Model, action: Action, problem: Option.Option<string>): Model {
	const failed = Option.isSome(problem)
	return {
		...model,
		problem: Option.orElse(problem, () => model.problem),
		waiting: failed
			? Array.filter(
					model.waiting,
					found => !(Option.contains(actedTile(action), found.id) && found.deletes === isDelete(action))
				)
			: model.waiting,
		writes: {count: Number.increment(model.writes.count), feedback: failed ? 'error' : 'success'}
	}
}

// Asks again for every picture that failed and a note still shows, also those a scroll left behind, so on a bad connection all of them are kept in the end.
export function retryPictures($: Step) {
	const lost = pipe(
		notesOf($.model.notes),
		Array.flatMap(note => Array.getSomes([note.picture, note.icon])),
		Array.dedupe,
		Array.filter(key => $.model.thumbnails[key] === 'failed')
	)
	return Array.isReadonlyArrayEmpty(lost) ? $ : $.run(Command.asNoop(LoadPictures.make({keys: lost})))
}

export function loadPictures($: Step, keys: readonly string[]) {
	const missing = Array.filter(keys, key => !Record.has($.model.thumbnails, key))
	return Array.isReadonlyArrayEmpty(missing) ? $.model : $.run(Command.asNoop(LoadPictures.make({keys: missing})))
}

export function keptFile(thumbnails: Model['thumbnails'], key: string) {
	return pipe(
		Record.get(thumbnails, key),
		Option.filter(result => result !== 'failed'),
		Option.map(Struct.get('file'))
	)
}

export function fetchedPictures(thumbnails: Model['thumbnails'], fetched: readonly Fetched[]): Model['thumbnails'] {
	return {
		...thumbnails,
		...Record.fromIterableWith(fetched, picture => [
			picture.key,
			Option.match(picture.file, {onNone: Function.constant('failed' as const), onSome: file => ({file})})
		])
	}
}

// The picture a list says would not load, by its key: it names one the device never got by that, and one it keeps by its file.
export function lostKey(thumbnails: Model['thumbnails'], picture: string) {
	return Array.findFirst(
		Record.keys(thumbnails),
		key => key === picture || Option.contains(keptFile(thumbnails, key), picture)
	)
}

// How long a save has been stuck, in its largest whole unit.
function stuckFor(minutes: number) {
	if (minutes < 60) return {count: minutes, unit: 'minute'}
	const hours = Math.floor(minutes / 60)
	return hours < 48 ? {count: hours, unit: 'hour'} : {count: Math.floor(hours / 24), unit: 'day'}
}

// Why a save is red: how long it has been stuck, as a wall says trouble, its last 24 hours with the stuck ones raised.
export function troubleOf(save: {readonly id: TileId; readonly title: string}, since: DateTime.Utc, now: DateTime.Utc) {
	const minutes = Number.max(1, Math.floor(Duration.toMinutes(DateTime.distance(since, now))))
	const stuck = stuckFor(minutes)
	return Tile.make({
		facts: [],
		figure: `${stuck.count}`,
		health: 'broken',
		hours: Array.makeBy(HOURS, at =>
			HOURS - at <= Math.ceil(minutes / 60)
				? Hour.make({health: 'broken', much: 2.6})
				: Hour.make({health: 'fine', much: 1})
		),
		id: save.id,
		name: save.title,
		words: `${stuck.unit}${stuck.count === 1 ? '' : 's'} stuck`
	})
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
	// What is under way with it, small on its tile.
	readonly state: Option.Option<string>
	readonly title: string
	readonly trouble: Option.Option<Tile>
}

// A save as each surface draws it: a note, or a share the phone still holds.
export type Save = SaveInput & {readonly href: string; readonly opens: number; readonly spoken: string}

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

function saveOf(input: SaveInput) {
	return {
		...input,
		href: tilePath(input.id),
		opens: pipe(
			input.pictures,
			Array.findFirstIndex(picture => Option.contains(input.picture, picture)),
			Option.getOrElse(Function.constant(0))
		),
		spoken: pipe(
			input.trouble,
			Option.map(tile => Tile.spoken(tile)),
			Option.orElse(() => Option.map(input.state, word => `${input.title}, ${word}`)),
			Option.getOrElse(Function.constant(input.title))
		)
	} satisfies Save
}

// A save is worked out again only when it changes, or as a stuck one's hours go by, so a clock tick redraws no other tile.
const saves = new WeakMap<Saved, {readonly now: DateTime.Utc; readonly save: Save}>()

function kept(from: Saved, now: DateTime.Utc, make: () => Save) {
	const known = saves.get(from)
	if (Predicate.isNotUndefined(known) && (known.now === now || Option.isNone(known.save.trouble))) return known.save
	const save = make()
	saves.set(from, {now, save})
	return save
}

// Everything saved: what is stuck first, then the shares on their way, then the notes, newest first.
export function savesOf(model: Model, now: DateTime.Utc) {
	const notes = notesOf(model.notes)
	const [stuck, fine] = Array.partition(
		[
			...pipe(
				model.refused,
				// One Stash has taken by now is a note already, by the same id.
				Array.filter(share => !Array.some(notes, note => TileId.make(note.id) === TileId.make(share.id))),
				Array.sortWith(Struct.get('queuedAt'), Order.flip(DateTime.Order)),
				Array.map(share =>
					kept(share, now, () => {
						const id = shareTile(share)
						const link = Option.fromUndefinedOr(captureTarget(share.text))
						const title = titleOf({
							file: Option.none(),
							openUrl: Option.none(),
							title: String.takeLeft(share.text, 200),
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
							state: Option.liftPredicate(Option.isSome(share.sending) ? 'Sending' : 'Not sent', () => !refused),
							title,
							trouble: Option.liftPredicate(troubleOf({id, title}, share.queuedAt, now), () => refused)
						})
					})
				)
			),
			...Array.map(notes, note =>
				kept(note, now, () => {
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
						// One with a reason waits for something, such as an AI key.
						state: Option.liftPredicate(
							Option.isSome(note.reason) ? STATUS.waiting : STATUS.reading,
							() => note.status !== 'ready' && !failed
						),
						title: note.title,
						trouble: Option.liftPredicate(troubleOf({id, title: note.title}, note.createdAt, now), () => failed)
					})
				})
			)
		],
		Filter.fromPredicate(save => Option.isSome(save.trouble))
	)
	return [
		...Array.map(stuck, (save, at) =>
			at === 0
				? save
				: {
						...save,
						// Beside a larger one it has room for its number alone, so its unit goes with it, as `3h`.
						trouble: Option.map(save.trouble, tile =>
							Tile.make({
								...Struct.pick(tile, Struct.keys(Tile.fields)),
								figure: `${tile.figure}${String.takeLeft(tile.words, 1)}`
							})
						)
					}
		),
		...fine
	]
}

// The one section, and a tile's width over its height.
export const SECTIONS = sections([{id: 'saves', label: 'Saves', symbol: 'photo'}])
export const TILE_SHAPE = 0.91

// What the viewer offers under a save, in the words of every surface.
export const SAVE_WORDS = {delete: DELETE.label, open: 'Open post', retry: 'Try again'} as const
