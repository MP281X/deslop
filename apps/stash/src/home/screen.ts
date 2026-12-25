import {
	Array,
	Cause,
	DateTime,
	Duration,
	Equal,
	Filter,
	Function,
	HashSet,
	MutableHashMap,
	Number,
	Option,
	Order,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {UiSchema} from 'effect/ui'
import type {Component} from 'effect/ui'

import {DELETE} from '@deslop/components/components'
import {STATUS, agoOf} from '@deslop/components/format'
import {HOURS, Hour, Tile, TileId} from '@deslop/components/wall'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Refused} from '#reads.ts'
import type {Run} from '#reads.ts'

import {NoteId, NoteTile, NotesError} from '#notes/contract.ts'
import type {Lesson} from '#notes/contract.ts'
import {captureTarget} from '#notes/shared.ts'
import {sourceMark, titleOf} from '#tiles/shared.ts'
import type {SourceMark} from '#tiles/shared.ts'

const ReadNotes = AsyncResult.Schema({
	error: Schema.Union([
		AuthError,
		NotesError,
		RpcClientError.RpcClientError,
		Schema.declare(Cause.isNoSuchElementError)
	]),
	success: Schema.Array(NoteTile)
})

type Saved = typeof Saved.Type
// What a tile stands for: a note, or a share the phone still holds.
export const Saved = Schema.Union([NoteTile, Refused])

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an effect/ui Model, whose evolve updates drop a class prototype
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	// The delete waiting for its question to be answered.
	asking: Schema.Option(Action),
	// A save opened from the wall leaves it behind for Back; one opened by an alert has none.
	hasListBehind: Schema.Boolean,
	// The pictures the page could not draw, by their key: they stand aside until they are tried again.
	lost: Schema.Array(Schema.String),
	notes: ReadNotes,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	route: WallRoute,
	// The writes under way: a save's tile waits, dimmed, until its own is answered.
	waiting: Schema.Array(Action),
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
	Dropped: {link: Schema.String},
	Notes: {result: Model.fields.notes},
	Open: {tile: TileId},
	PictureFailed: {key: Schema.String},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	RetryPictures: {},
	Route: {route: WallRoute},
	Run: {action: Action},
	Settled: {action: Action, problem: Schema.OptionFromUndefinedOr(Schema.String), saved: Schema.Option(NoteId)},
	Wake: {}
})

export type Step = Component.Step<Model, Message, never, Run>

export function initialModel(route: WallRoute): Model {
	return {
		account: AsyncResult.initial(),
		asking: Option.none(),
		hasListBehind: false,
		lost: [],
		notes: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		route,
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
function shareTile(share: {readonly id: string}) {
	return TileId.make(`share:${share.id}`)
}

// The tile an action waits on; saving a new post waits on none.
export function actedTile(action: Action) {
	return Action.match(action, {
		Capture: () => Option.none<TileId>(),
		Delete: input => Option.some(TileId.make(input.id)),
		Discard: input => Option.some(shareTile(input)),
		Retry: input => Option.some(TileId.make(input.id))
	})
}

function isDelete(action: Action) {
	return Action.isAnyOf(['Delete', 'Discard'])(action)
}

// A write sent: its tile waits from now. One already waiting takes no second write, but for the delete of one being read again.
export function begin(model: Model, action: Action): Option.Option<Model> {
	const tile = actedTile(action)
	if (Option.isNone(tile)) return Option.some(model)
	return Array.some(
		model.waiting,
		found => Equal.equals(actedTile(found), tile) && (isDelete(found) || !isDelete(action))
	)
		? Option.none()
		: Option.some({...model, waiting: [...model.waiting, action]})
}

// A write answered: its tile leaves the wall or reads again at once, before the next list says so. A failure says why and wakes it.
export function settle(model: Model, action: Action, problem: Option.Option<string>): Model {
	const failed = Option.isSome(problem)
	const settled = failed ? Option.none() : actedTile(action)
	return {
		...model,
		notes: AsyncResult.map(
			model.notes,
			Array.flatMap(note => {
				if (!Option.contains(settled, TileId.make(note.id))) return [note]
				if (isDelete(action)) return []
				return [
					NoteTile.make({...Struct.omit(note, []), reason: Option.none(), retryAt: Option.none(), status: 'organizing'})
				]
			})
		),
		problem: Option.orElse(problem, () => model.problem),
		refused: Array.filter(model.refused, share => !Option.contains(settled, shareTile(share))),
		waiting: Array.difference(model.waiting, [action]),
		writes: {count: Number.increment(model.writes.count), feedback: failed ? 'error' : 'success'}
	}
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
	// The rules it taught its tags.
	readonly lessons: readonly Lesson[]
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
	// What is under way with it, small on its tile.
	readonly state: Option.Option<string>
	readonly summary: string
	readonly tags: readonly string[]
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

// Where an opened save is from and how long ago it was saved, and what is under way with it.
export function originOf(save: Save, now: DateTime.Utc) {
	return Array.join([save.mark.label, agoOf(save.savedAt, now), ...Option.toArray(save.state)], ' · ')
}

function saveOf(input: SaveInput) {
	return {
		...input,
		href: Tile.address(input.id),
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

// A save is worked out again only when it changes, or as a stuck one's hours go by, so a new list or a clock tick redraws no other tile.
const saves = MutableHashMap.empty<string, {readonly from: Saved; readonly now: DateTime.Utc; readonly save: Save}>()
const isSame = Schema.toEquivalence(Saved)

function kept(from: Saved, now: DateTime.Utc, make: () => Save) {
	return pipe(
		MutableHashMap.get(saves, from.id),
		Option.filter(known => isSame(known.from, from) && (known.now === now || Option.isNone(known.save.trouble))),
		Option.map(Struct.get('save')),
		Option.getOrElse(() => {
			const save = make()
			MutableHashMap.set(saves, from.id, {from, now, save})
			return save
		})
	)
}

// Everything saved: what is stuck first, then the shares on their way, then the notes, newest first.
export function savesOf(model: Model, now: DateTime.Utc) {
	const notes = notesOf(model.notes)
	// No title stays behind once its save is gone, or all are after a sign-out.
	const listed = HashSet.fromIterable<string>(Array.map([...model.refused, ...notes], Struct.get('id')))
	for (const id of Array.fromIterable(MutableHashMap.keys(saves))) {
		if (!HashSet.has(listed, id)) MutableHashMap.remove(saves, id)
	}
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
							lessons: [],
							link,
							mark: sourceMark(link, {photo: share.text === 'Photo'}),
							picture: Option.none(),
							pictures: [],
							reason: share.refusal,
							retries: Option.none(),
							savedAt: share.queuedAt,
							state: Option.liftPredicate(Option.isSome(share.sending) ? 'Sending' : 'Not sent', () => !refused),
							summary: '',
							tags: [],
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
						lessons: note.lessons,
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
						// One with a reason waits for something, such as an AI key.
						state: Option.liftPredicate(
							Option.isSome(note.reason) ? STATUS.waiting : STATUS.reading,
							() => note.status !== 'ready' && !failed
						),
						summary: note.summary,
						tags: note.tags,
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

// A save's own picture, small as a tile draws it.
export function wallPicture(key: string) {
	return `${key}&size=wall`
}

// What the page holds, and a tile's width over its height.
export const SAVES = {label: 'Saves', symbol: 'photo'} as const
export const TILE_SHAPE = 0.91

// What the viewer offers under a save, in the words of every surface.
export const SAVE_WORDS = {delete: DELETE.label, open: 'Open post', retry: 'Try again'} as const
