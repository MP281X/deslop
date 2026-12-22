import {Array, Duration, Function, HashSet, Number, Option, Result, Schema, Struct, pipe} from 'effect'

import type {Press} from './model.ts'

// How long a screen offers Undo; the server keeps what was deleted for longer, so a slow Undo still finds it.
export const UNDO_SHOWN = Duration.seconds(8)

// How long the item opened in a deleted one's place is on screen before Delete acts on it, however fast it loaded: a double press takes one item, never two.
export const OPEN_SETTLES = Duration.millis(500)

// The one Undo a screen offers, on both platforms: which delete it takes back, what that deleted, such as `Deleted “Milano to Udine”`, and the press that brings it back.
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
	// The row above it when it left, under which Undo puts it back until the list has it again; none at the top.
	readonly after: Option.Option<string>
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
	// The delete the one Undo takes back: always the latest, until it is used, runs out or its delete fails.
	readonly offered: Option.Option<number>
	// The item opened in a deleted one's place, until it is on screen: Delete is ignored on it, so a second tap never takes an item nobody saw.
	readonly settling: Option.Option<string>
}

// The field a model declares for its deletes, over the schema of its rows.
export function deletionsOf<Row extends Schema.Codec<DeletedRow, unknown>>(row: Row) {
	return Schema.Struct({
		attempts: Schema.Int,
		items: Schema.Array(
			Schema.Struct({
				after: Schema.Option(Schema.String),
				attempt: Schema.Int,
				heard: Schema.Boolean,
				missing: Schema.Boolean,
				open: Schema.Boolean,
				over: Schema.Boolean,
				row,
				stage: Stage
			})
		),
		offered: Schema.Option(Schema.Int),
		settling: Schema.Option(Schema.String)
	})
}

export const NO_DELETIONS: Deletions<never> = {attempts: 0, items: [], offered: Option.none(), settling: Option.none()}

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

// An undone row under the one it stood under, or first; the list's own once it has it.
function putBack<Row extends DeletedRow>(shown: readonly Row[], item: Deletion<Row>) {
	if (Array.some(shown, row => row.id === item.row.id)) return shown
	const at = pipe(
		item.after,
		Option.flatMap(id => Array.findFirstIndex(shown, row => row.id === id)),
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
	return Array.reduce<Deletion<Row>, readonly Row[]>(
		back,
		Array.filter(listed, row => !HashSet.has(ids, row.id)),
		putBack
	)
}

function find<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return Array.findFirst(state.items, item => item.attempt === attempt)
}

function staged<Row extends DeletedRow>(state: Deletions<Row>, attempt: number, stage: Stage) {
	return Array.map(state.items, item => (item.attempt === attempt ? {...item, stage} : item))
}

function without<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return Array.filter(state.items, item => item.attempt !== attempt)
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
	return pipe(
		input.rows,
		Array.findFirst(row => row.id === input.id),
		Option.map(row => ({
			attempt,
			deletions: {
				attempts: attempt,
				items: [
					// One unsure loses its offer to this one, so the list says what became of it.
					...Array.filter(state.items, item => item.row.id !== input.id && item.stage !== 'unsure'),
					{
						after: pipe(
							input.listed ?? input.rows,
							Array.takeWhile(above => above.id !== input.id),
							Array.last,
							Option.map(Struct.get('id'))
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
				offered: Option.some(attempt),
				settling: open ? Option.map(next, Struct.get('id')) : state.settling
			} satisfies Deletions<Row>,
			opens: Option.liftPredicate(next, () => open)
		}))
	)
}

// The delete the one Undo takes back.
export function offeredUndo<Row extends DeletedRow>(state: Deletions<Row>) {
	return Option.flatMap(state.offered, attempt => find(state, attempt))
}

// The delete whose time runs out next, `UNDO_SHOWN` after it is named here: the one on offer, else the latest still hidden, so a row the list has all along, such as one saved again, never stays hidden for good.
export function undoEnds(state: Deletions<DeletedRow>) {
	return Option.orElse(state.offered, () =>
		pipe(
			state.items,
			Array.findLast(item => isAway(item) && !item.over),
			Option.map(Struct.get('attempt'))
		)
	)
}

// Whether a delete or an Undo still waits for the server, which a sign-out must too.
export function isDeleting(state: Deletions<DeletedRow>) {
	return Array.some(state.items, item => item.stage === 'restoring' || (item.stage === 'deleting' && !item.missing))
}

// Undo, at the tap, of the delete whose offer was pressed: none once another has taken its place, so a press never brings back what it did not name. The row is back at once, `opens` when it was the open one. The screen asks the server for it once its delete has ended, whatever that answers, since the server may run two requests in any order; from here the delete's own answer says nothing.
export function undoDelete<Row extends DeletedRow>(state: Deletions<Row>, attempt: number) {
	return pipe(
		offeredUndo(state),
		Option.filter(item => item.attempt === attempt),
		Option.map(item => ({
			attempt: item.attempt,
			deletions: {
				...state,
				items: staged(state, item.attempt, 'restoring'),
				offered: Option.none(),
				settling: item.open ? Option.none() : state.settling
			} satisfies Deletions<Row>,
			opens: Option.liftPredicate(item.row, () => item.open),
			row: item.row
		}))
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
					? Option.contains(reply.failure, 'unsure') && Option.contains(state.offered, reply.attempt)
					: !item.over || !item.missing
				const stage = failed ? 'unsure' : 'deleted'
				return {
					deletions: {
						...state,
						items: keeps ? staged(state, reply.attempt, stage) : without(state, reply.attempt),
						offered: Option.filter(state.offered, attempt => keeps || attempt !== reply.attempt)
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
				return Option.contains(state.offered, item.attempt) || (HashSet.has(ids, item.row.id) && !item.missing)
			}),
			Array.map(item =>
				isNews(item.row)
					? {...item, heard: item.stage === 'deleted', missing: item.missing || !HashSet.has(ids, item.row.id)}
					: item
			)
		)
	}
}

// The server answered an Undo, or never did. One that never reached it, or got no answer, takes the row away again and offers Undo once more, unless a later delete's is on offer; one refused leaves the row to the list. `listed` is the list as last read.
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
				items: listed ? without(state, reply.attempt) : staged(state, reply.attempt, 'restored')
			}),
			onSome: failure =>
				failure === 'refused' || Option.isSome(state.offered)
					? {...state, items: without(state, reply.attempt)}
					: {...state, items: staged(state, reply.attempt, 'unsure'), offered: Option.some(reply.attempt)}
		}),
		failed: Option.isSome(reply.failure)
	}
}

// The offer ran out, `UNDO_SHOWN` after its delete; a later delete's stays. The list alone then says what is left of this delete and those before it, but for one still unanswered, and one that landed while no list came since, such as with the connection lost: that stays away until the next.
export function undoExpired<Row extends DeletedRow>(state: Deletions<Row>, attempt: number): Deletions<Row> {
	return {
		...state,
		items: pipe(
			state.items,
			Array.filter(
				item =>
					item.attempt > attempt ||
					!isAway(item) ||
					(item.stage === 'deleting' && !item.missing) ||
					(item.stage === 'deleted' && !item.missing && !item.heard)
			),
			Array.map(item => (item.attempt > attempt ? item : {...item, over: true}))
		),
		offered: Option.filter(state.offered, offered => offered !== attempt)
	}
}

// The item opened in a deleted one's place is on screen, or could not be read, so Delete acts on it again; an item the person opens settles it too.
export function openSettled<Row extends DeletedRow>(state: Deletions<Row>): Deletions<Row> {
	return {...state, settling: Option.none()}
}
