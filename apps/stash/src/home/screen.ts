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

import {STATUS, agoOf, countOf, withUnit} from '@deslop/components/format'
import type {TileBadgeOptions} from '@deslop/components/model'
import {TileId} from '@deslop/components/wall'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {paneRead} from '@deslop/runtime/client/pane'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, List, Refused} from '#reads.ts'
import type {Run} from '#reads.ts'

import {NoteId, NotePage, NoteTile, NotesError} from '#notes/contract.ts'
import {captureTarget} from '#notes/shared.ts'
import {sourceMark, titleOf} from '#tiles/shared.ts'
import type {SourceMark} from '#tiles/shared.ts'

const NOTHING = NotePage.make({note: '', shapes: {}})

const ReadError = Schema.Union([
	AuthError,
	NotesError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
const ReadPage = AsyncResult.Schema({error: ReadError, success: NotePage})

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
	// The save opened last: what it and those about it say stays drawn as it closes.
	last: Schema.Option(TileId),
	// The pictures the page could not draw, by their key: they stand aside until they are tried again.
	lost: Schema.Array(Schema.String),
	notes: AsyncResult.Schema({error: ReadError, success: List}),
	// What the saves opened, and those a swipe from them, say.
	pages: Schema.Record(NoteId, ReadPage),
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
	// The bar over the wall: everything, or the saves of one tag.
	Choose: {kind: Schema.String},
	Close: {},
	// The question answered with Delete.
	Confirm: {},
	DismissProblem: {},
	DismissQuestion: {},
	Dropped: {link: Schema.String},
	Notes: {result: Model.fields.notes},
	Open: {tile: TileId},
	Page: {id: NoteId, result: ReadPage},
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
		last: route.search.tile,
		lost: [],
		notes: AsyncResult.initial(),
		pages: {},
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
	return Option.match(AsyncResult.value(notes), {onNone: Array.empty<NoteTile>, onSome: Struct.get('notes')})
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
		notes: AsyncResult.map(model.notes, list =>
			List.make({
				notes: Array.flatMap(list.notes, note => {
					if (!Option.contains(settled, TileId.make(note.id))) return [note]
					if (isDelete(action)) return []
					return [
						NoteTile.make({
							...Struct.omit(note, []),
							reason: Option.none(),
							retryAt: Option.none(),
							status: 'organizing'
						})
					]
				}),
				revision: list.revision,
				tags: list.tags
			})
		),
		problem: Option.orElse(problem, () => model.problem),
		refused: Array.filter(model.refused, share => !Option.contains(settled, shareTile(share))),
		waiting: Array.difference(model.waiting, [action]),
		writes: {count: Number.increment(model.writes.count), feedback: failed ? 'error' : 'success'}
	}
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
export function nearOf(saves: readonly Save[], model: Model, now: DateTime.Utc) {
	return pipe(
		model.last,
		Option.flatMap(id => Array.findFirstIndex(saves, save => save.id === id)),
		Option.match({onNone: Array.empty<Save>, onSome: at => pipe(saves, Array.take(at + 3), Array.drop(at - 2))}),
		Array.map(save => {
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
				read: paneRead([read], {app: 'Stash', noun: 'the note'}),
				site: Option.isSome(icon) ? save.mark.label : undefined
			}
		})
	)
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

// A save is worked out again only when it changes, or as a stuck one's hours go by, so a new list or a clock tick redraws no other tile.
const saves = MutableHashMap.empty<string, {readonly from: Saved; readonly now: DateTime.Utc; readonly save: Save}>()
const isSame = Schema.toEquivalence(Saved)

function kept(from: Saved, now: DateTime.Utc, make: () => Save) {
	return pipe(
		MutableHashMap.get(saves, from.id),
		Option.filter(known => isSame(known.from, from) && (known.now === now || Option.isNone(known.save.stuck))),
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

// The saves of that kind, and the one open over them whatever its tags have become.
export function shownOf(model: Model, now: DateTime.Utc) {
	const kind = kindOf(model)
	return Array.filter(
		savesOf(model, now),
		save =>
			kind === EVERYTHING.id || Array.contains(save.tags, kind) || Option.contains(model.route.search.tile, save.id)
	)
}

// A save's own picture, small as a tile draws it.
export function wallPicture(key: string) {
	return `${key}&size=wall`
}

// What the page holds.
export const SAVES = {label: 'Saves', symbol: 'photo'} as const
