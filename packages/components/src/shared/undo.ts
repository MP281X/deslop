import {
	Array,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Result,
	Schema,
	Struct,
	pipe
} from 'effect'

import type {Press} from './model.ts'

// How long a screen offers Undo; the server keeps what was deleted for longer, so a slow Undo still finds it.
export const UNDO_SHOWN = Duration.seconds(8)

// The most deletes one Undo takes back. At `UNDO_SHOWN` apart the first is four minutes old, and the server keeps it for five.
const UNDO_RUN = 30

// How long the item opened in a deleted one's place is on screen before Delete acts on it, however fast it loaded: a double press takes one item, never two.
export const OPEN_SETTLES = Duration.millis(500)

// The one Undo a screen offers, on both platforms: the latest delete it takes back, what went while it stood, such as `Deleted “Milano to Udine”` or `Deleted 3 trips`, and the press that brings it all back.
export type UndoOptions = {readonly attempt: number; readonly text: string; readonly undo: Press}

export type DeletedRow = {readonly id: string}

export type Stage = typeof Stage.Type
// Deleting until the server answers, then deleted, or unsure when no answer came, which the list settles once Undo is no longer offered; at Undo restoring until the server answers, then restored until the list has it.
export const Stage = Schema.Literals(['deleting', 'deleted', 'unsure', 'restoring', 'restored'])

export type DeleteFailure = typeof DeleteFailure.Type
// Why the server did not do it: it refused, was never reached, or never answered, so it may have done it all the same.
export const DeleteFailure = Schema.Literals(['refused', 'unsent', 'unsure'])

// One item on its way out, or back: hidden at the tap, and back in its place at Undo, whatever the list has heard by then.
export type Deletion<Row extends DeletedRow> = {
	// The rows above it when it left, also those already deleted then: Undo puts it back under the nearest one there until the list has it again.
	readonly above: readonly string[]
	// Which delete this is, so a late reply to an earlier one answers nothing.
	readonly attempt: number
	// A list was read since the server answered, so once the offer runs out the list alone says what is left of it.
	readonly heard: boolean
	// A list read since no longer had it, so the delete landed whatever its answer says, and a list that has it again is news.
	readonly missing: boolean
	// The item was open, so Undo opens it again.
	readonly open: boolean
	// Its offer ran out before the server answered.
	readonly over: boolean
	readonly row: Row
	readonly stage: Stage
}

// What a screen's model keeps of its deletes.
export type Deletions<Row extends DeletedRow> = {
	readonly attempts: number
	readonly items: readonly Deletion<Row>[]
	// The deletes the one Undo takes back, in turn: every one made while it stood, until it is used or runs out; one whose delete fails leaves it.
	readonly offered: readonly number[]
	// The item opened in a deleted one's place, until it is on screen: Delete is ignored on it, so a second tap never takes an item nobody saw.
	readonly settling: Option.Option<string>
}

// The field a model declares for its deletes, over the schema of its rows.
export function deletionsOf<Row extends Schema.Codec<DeletedRow, unknown>>(row: Row) {
	return Schema.Struct({
		attempts: Schema.Int,
		items: Schema.Array(
			Schema.Struct({
				above: Schema.Array(Schema.String),
				attempt: Schema.Int,
				heard: Schema.Boolean,
				missing: Schema.Boolean,
				open: Schema.Boolean,
				over: Schema.Boolean,
				row,
				stage: Stage
			})
		),
		offered: Schema.Array(Schema.Int),
		settling: Schema.Option(Schema.String)
	})
}

export const NO_DELETIONS: Deletions<never> = {attempts: 0, items: [], offered: [], settling: Option.none()}

function isAway(item: Deletion<DeletedRow>) {
	return item.stage === 'deleting' || item.stage === 'deleted' || item.stage === 'unsure'
}

// The row to open once one goes: the next, else the previous, else none.
export function openAfterDelete<Row extends DeletedRow>(rows: readonly Row[], id: string) {
	return pipe(
		rows,
		Array.findFirstIndex(row => row.id === id),
		Option.flatMap(index =>
			pipe(
				rows,
				Array.get(Number.increment(index)),
				Option.orElse(() => Array.get(rows, Number.decrement(index)))
			)
		)
	)
}

// An undone row under the nearest of those it stood under, or first; the list's own once it has it.
function putBack<Row extends DeletedRow>(shown: readonly Row[], item: Deletion<Row>) {
	if (Array.some(shown, row => row.id === item.row.id)) return shown
	const above = HashSet.fromIterable(item.above)
	const at = pipe(
		shown,
		Array.findLastIndex(row => HashSet.has(above, row.id)),
		Option.match({onNone: Function.constant(0), onSome: Number.increment})
	)
	return [...Array.take(shown, at), item.row, ...Array.drop(shown, at)]
}

// Every list's rows: without the deleted, and with an undone one in its place before the list has it again.
export function shownRows<Row extends DeletedRow>(state: Deletions<Row>, listed: readonly Row[]): readonly Row[] {
	if (Array.isReadonlyArrayEmpty(state.items)) return listed
	const [back, away] = Array.partition(state.items, item =>
		isAway(item) ? Result.fail(item.row.id) : Result.succeed(item)
	)
	const ids = HashSet.fromIterable(away)
	// The last to go comes back first, so each finds the rows it left.
	return Array.reduceRight<Deletion<Row>, readonly Row[]>(
		back,
		Array.filter(listed, row => !HashSet.has(ids, row.id)),
		putBack
	)
}

function find<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return Array.findFirst(state.items, item => item.attempt === attempt)
}

function staged<Row extends DeletedRow>(state: Deletions<Row>, attempts: readonly number[], stage: Stage) {
	const moved = HashSet.fromIterable(attempts)
	return Array.map(state.items, item => (HashSet.has(moved, item.attempt) ? {...item, stage} : item))
}

function without<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return Array.filter(state.items, item => item.attempt !== attempt)
}

// The deletes the one Undo takes back, in turn, and the latest of them, which names the offer; none while none is on offer.
export function offeredUndo<Row extends DeletedRow>(state: Deletions<Row>) {
	const offered = HashSet.fromIterable(state.offered)
	return pipe(
		state.items,
		Array.filter(item => HashSet.has(offered, item.attempt)),
		Option.liftPredicate(Array.isArrayNonEmpty),
		Option.map(items => ({attempt: Array.lastNonEmpty(items).attempt, items}))
	)
}

// Takes these deletes off the offer. The list alone then says what is left of them, but for one still unanswered, and one that landed while no list came since, such as with the connection lost: that stays away until the next.
function withoutOffer<Row extends DeletedRow>(state: Deletions<Row>, isOver: Predicate.Predicate<number>) {
	return {
		...state,
		items: pipe(
			state.items,
			Array.filter(
				item =>
					!isOver(item.attempt) ||
					!isAway(item) ||
					(item.stage === 'deleting' && !item.missing) ||
					(item.stage === 'deleted' && !item.missing && !item.heard)
			),
			Array.map(item => (isOver(item.attempt) ? {...item, over: true} : item))
		),
		offered: Array.filter(state.offered, Predicate.not(isOver))
	}
}

export type DeleteRowOptions<Row extends DeletedRow> = {
	readonly id: string
	// The list in its own order, where the screen shows it in another, such as with what needs a look first: Undo puts the row back by it.
	readonly listed?: readonly Row[] | undefined
	readonly open: Option.Option<string>
	readonly rows: readonly Row[]
}

// Delete, at the tap. `rows` are those on screen in their order and `open` the item on show. `opens` says where the screen goes when the open item is the one that left: to a neighbour, which was not opened by the person and must not be marked so, or to its empty state. None when there is nothing to do: the item already left, was only just opened in another's place, or its last Undo is unanswered.
export function deleteRow<Row extends DeletedRow>(state: Deletions<Row>, input: DeleteRowOptions<Row>) {
	if (
		Option.contains(state.settling, input.id) ||
		Array.some(state.items, item => item.row.id === input.id && item.stage === 'restoring')
	) {
		return Option.none()
	}
	const attempt = Number.increment(state.attempts)
	const open = Option.contains(input.open, input.id)
	const next = openAfterDelete(input.rows, input.id)
	// Those the new offer joins, but for this very row and any older than one Undo takes back.
	const joined = pipe(
		offeredUndo(state),
		Option.match({onNone: Array.empty<Deletion<Row>>, onSome: Struct.get('items')}),
		Array.filter(item => item.row.id !== input.id),
		Array.map(Struct.get('attempt')),
		Array.takeRight(Number.decrement(UNDO_RUN))
	)
	const oldest = Option.getOrElse(Array.head(joined), Function.constant(attempt))
	return pipe(
		input.rows,
		Array.findFirst(row => row.id === input.id),
		Option.map(row => ({
			attempt,
			deletions: {
				attempts: attempt,
				items: [
					...Array.filter(withoutOffer(state, offered => offered < oldest).items, item => item.row.id !== input.id),
					{
						above: pipe(
							Array.reduceRight<Deletion<Row>, readonly Row[]>(state.items, input.listed ?? input.rows, putBack),
							Array.takeWhile(above => above.id !== input.id),
							Array.map(Struct.get('id'))
						),
						attempt,
						heard: false,
						missing: false,
						open,
						over: false,
						row,
						stage: 'deleting'
					}
				],
				offered: Array.append(joined, attempt),
				settling: open ? Option.map(next, Struct.get('id')) : state.settling
			} satisfies Deletions<Row>,
			opens: Option.liftPredicate(next, () => open)
		}))
	)
}

// Whether a delete or an Undo still waits for the server, which a sign-out must too.
export function isDeleting(state: Deletions<DeletedRow>) {
	return Array.some(state.items, item => item.stage === 'restoring' || (item.stage === 'deleting' && !item.missing))
}

// The rows back at once, `opens` the first of them that was open, which is where the person was. The screen asks the server for each once its delete has ended, whatever that answers, since the server may run two requests in any order; from here the delete's own answer says nothing.
function bringBack<Row extends DeletedRow>(state: Deletions<Row>, items: Array.NonEmptyReadonlyArray<Deletion<Row>>) {
	const attempts = Array.map(items, Struct.get('attempt'))
	const open = Array.findFirst(items, Struct.get('open'))
	return {
		deletions: {
			...state,
			items: staged(state, attempts, 'restoring'),
			offered: Array.difference(state.offered, attempts),
			settling: Option.isSome(open) ? Option.none() : state.settling
		} satisfies Deletions<Row>,
		opens: Option.map(open, Struct.get('row')),
		undone: Array.map(items, Struct.pick(['attempt', 'row']))
	}
}

// Undo, at the tap, of all that the offer pressed names: none once a later delete joined it, so a press never brings back what it did not name.
export function undoDelete<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return pipe(
		offeredUndo(state),
		Option.filter(offer => offer.attempt === attempt),
		Option.map(offer => bringBack(state, offer.items))
	)
}

// Brings back one row on offer alone, such as a note whose link was saved again; the others stay on offer.
export function undoRow<Row extends DeletedRow>(state: Deletions<Row>, id: string) {
	return pipe(
		offeredUndo(state),
		Option.flatMap(offer => Array.findFirst(offer.items, item => item.row.id === id)),
		Option.map(item => bringBack(state, [item]))
	)
}

// The server answered a delete, or never did. One that failed puts the row back where it was; one unsure keeps it away while Undo is offered, then the list decides. `failed` says whether to tell why: not once the list shows it landed, nor after an Undo.
export function deleteAnswered<Row extends DeletedRow>(
	state: Deletions<Row>,
	reply: {readonly attempt: number; readonly failure: Option.Option<DeleteFailure>}
) {
	return pipe(
		find(state, reply.attempt),
		Option.filter(item => item.stage === 'deleting'),
		Option.match({
			onNone: () => ({deletions: state, failed: false}),
			onSome: item => {
				const failed = Option.isSome(reply.failure) && !item.missing
				const keeps = failed
					? Option.contains(reply.failure, 'unsure') && Array.contains(state.offered, reply.attempt)
					: !item.over || !item.missing
				const stage = failed ? 'unsure' : 'deleted'
				return {
					deletions: {
						...state,
						items: keeps ? staged(state, [reply.attempt], stage) : without(state, reply.attempt),
						offered: Array.filter(state.offered, attempt => keeps || attempt !== reply.attempt)
					} satisfies Deletions<Row>,
					failed
				}
			}
		})
	)
}

// The list was read again: what it already says is no longer held here. A list read before a delete landed still has the row, which stays hidden, as does every row Undo is still offered for, since what a late list says may be about an earlier delete; after that, one that had let it go and has it again got it from elsewhere, such as the same link saved again. One unsure, or whose Undo is on its way, is let go as soon as it came back; once an Undo was answered, the next list decides. `isNews` says whether a row's list was read anew: the same one handed over again, such as when the connection drops, tells nothing.
export function rowsRead<Row extends DeletedRow>(
	state: Deletions<Row>,
	listed: readonly DeletedRow[],
	isNews: (row: Row) => boolean = Function.constTrue
): Deletions<Row> {
	if (Array.isReadonlyArrayEmpty(state.items)) return state
	const ids = HashSet.fromIterable(Array.map(listed, Struct.get('id')))
	const offered = HashSet.fromIterable(state.offered)
	return {
		...state,
		items: pipe(
			state.items,
			Array.filter(item => {
				if (!isNews(item.row)) return true
				if (item.stage === 'restored') return false
				const cameBack = HashSet.has(ids, item.row.id) && item.missing
				if (item.stage === 'restoring' || item.stage === 'unsure') return !cameBack
				if (item.over && item.stage === 'deleted') return false
				return HashSet.has(offered, item.attempt) || (HashSet.has(ids, item.row.id) && !item.missing)
			}),
			Array.map(item =>
				isNews(item.row)
					? {...item, heard: item.stage === 'deleted', missing: item.missing || !HashSet.has(ids, item.row.id)}
					: item
			)
		)
	}
}

// The server answered an Undo, or never did. One that never reached it, or got no answer, takes the row away again and offers Undo once more, with whatever else is on offer; one refused leaves the row to the list. `listed` is the list as last read.
export function undoAnswered<Row extends DeletedRow>(
	state: Deletions<Row>,
	reply: {
		readonly attempt: number
		readonly failure: Option.Option<DeleteFailure>
		readonly listed: readonly DeletedRow[]
	}
) {
	// The list had it back before the answer came.
	const found = find(state, reply.attempt)
	if (Option.isNone(found)) return {deletions: state, failed: false}
	const listed = Option.exists(found, item => Array.some(reply.listed, row => row.id === item.row.id))
	return {
		deletions: Option.match(reply.failure, {
			onNone: () => ({
				...state,
				items: listed ? without(state, reply.attempt) : staged(state, [reply.attempt], 'restored')
			}),
			onSome: failure =>
				failure === 'refused'
					? {...state, items: without(state, reply.attempt)}
					: {
							...state,
							items: staged(state, [reply.attempt], 'unsure'),
							offered: Array.sort([...state.offered, reply.attempt], Order.Number)
						}
		}),
		failed: Option.isSome(reply.failure)
	}
}

// The offer ran out, `UNDO_SHOWN` after its latest delete.
export function undoExpired<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return withoutOffer(state, offered => offered <= attempt)
}

// Undo no longer brings back this one, such as a key another was saved in place of; the others stay on offer.
export function undoLeft<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return withoutOffer(state, offered => offered === attempt)
}

// The item opened in a deleted one's place is on screen, or could not be read, so Delete acts on it again; an item the person opens settles it too.
export function openSettled<Row extends DeletedRow>(state: Deletions<Row>): Deletions<Row> {
	return {...state, settling: Option.none()}
}
