import {Array, Duration, Function, HashSet, Number, Option, Result, Schema, Struct, pipe} from 'effect'

import type {Press} from './model.ts'

// How long a screen offers Undo; the server keeps what was deleted for longer, so a slow Undo still finds it.
export const UNDO_SHOWN = Duration.seconds(8)

// How long the item opened in a deleted one's place is on screen before Delete acts on it, however fast it loaded: a double press takes one item, never two.
export const OPEN_SETTLES = Duration.millis(500)

// The one Undo a screen offers, on both platforms: what was deleted, such as `Deleted “Milano to Udine”`, and the press that brings it back.
export type UndoOptions = {readonly text: string; readonly undo: Press}

export type DeleteProgress = typeof DeleteProgress.Type
// How far a delete is when it is undone: the server answered it, a list already omits what it took, or neither yet.
export const DeleteProgress = Schema.Literals(['answered', 'landed', 'pending'])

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

// Delete, at the tap. `rows` are those on screen in their order and `open` the item on show. `opens` says where the screen goes when the open item is the one that left: to a neighbour, which was not opened by the person and must not be marked so, or to its empty state. None when there is nothing to do: the item already left, or was only just opened in another's place.
export function deleteRow<Row extends DeletedRow>(
	state: Deletions<Row>,
	input: {readonly id: string; readonly open: Option.Option<string>; readonly rows: readonly Row[]}
) {
	if (Option.contains(state.settling, input.id)) return Option.none()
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
					// Deleted again after an Undo, only its latest delete counts; one unsure loses its offer to this one, so the list says what became of it.
					...Array.filter(state.items, item => item.row.id !== input.id && item.stage !== 'unsure'),
					{
						after: pipe(
							input.rows,
							Array.takeWhile(above => above.id !== input.id),
							Array.last,
							Option.map(Struct.get('id'))
						),
						attempt,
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

// Whether a delete or an Undo still waits for the server, which a sign-out must too.
export function isDeleting(state: Deletions<DeletedRow>) {
	return Array.some(state.items, item => item.stage === 'restoring' || (item.stage === 'deleting' && !item.missing))
}

// Undo, at the tap: the row is back at once, `opens` when it was the open one, and the screen asks the server for it now, in its order after the delete, whose `progress` says whether that is over; from here the delete's own answer says nothing.
export function undoDelete<Row extends DeletedRow>(state: Deletions<Row>) {
	return Option.map(offeredUndo(state), item => {
		const unanswered: DeleteProgress = item.missing ? 'landed' : 'pending'
		return {
			attempt: item.attempt,
			deletions: {
				...state,
				items: staged(state, item.attempt, 'restoring'),
				offered: Option.none(),
				settling: item.open ? Option.none() : state.settling
			} satisfies Deletions<Row>,
			opens: Option.liftPredicate(item.row, () => item.open),
			progress: item.stage === 'deleting' ? unanswered : ('answered' as const),
			row: item.row
		}
	})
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
					: !item.over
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

// The list was read again: what it already says is no longer held here. A list read before a delete landed still has the row, which stays hidden; one that had let it go and has it again got it back, by Undo or from elsewhere, such as the same link saved again.
export function rowsRead<Row extends DeletedRow>(state: Deletions<Row>, listed: readonly DeletedRow[]): Deletions<Row> {
	if (Array.isReadonlyArrayEmpty(state.items)) return state
	const ids = HashSet.fromIterable(Array.map(listed, Struct.get('id')))
	return {
		...state,
		items: pipe(
			state.items,
			Array.filter(item => {
				if (HashSet.has(ids, item.row.id)) return !item.missing && item.stage !== 'restored'
				// Kept while Undo can still bring it back.
				return !isAway(item) || Option.contains(state.offered, item.attempt)
			}),
			Array.map(item => (HashSet.has(ids, item.row.id) ? item : {...item, missing: true}))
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
	if (Option.isNone(find(state, reply.attempt))) return {deletions: state, failed: false}
	return {
		deletions: rowsRead(
			Option.match(reply.failure, {
				onNone: () => ({...state, items: staged(state, reply.attempt, 'restored')}),
				onSome: failure =>
					failure === 'refused' || Option.isSome(state.offered)
						? {...state, items: without(state, reply.attempt)}
						: {...state, items: staged(state, reply.attempt, 'unsure'), offered: Option.some(reply.attempt)}
			}),
			reply.listed
		),
		failed: Option.isSome(reply.failure)
	}
}

// The offer ran out, `UNDO_SHOWN` after its delete; a later delete's stays. The list has been read since, so it alone says what is left of this delete and those before it, but for one still unanswered.
export function undoExpired<Row extends DeletedRow>(state: Deletions<Row>, attempt: number): Deletions<Row> {
	return {
		...state,
		items: pipe(
			state.items,
			Array.filter(item => item.attempt > attempt || !isAway(item) || (item.stage === 'deleting' && !item.missing)),
			Array.map(item => (item.attempt > attempt ? item : {...item, over: true}))
		),
		offered: Option.filter(state.offered, offered => offered !== attempt)
	}
}

// The item opened in a deleted one's place is on screen, or could not be read, so Delete acts on it again; an item the person opens settles it too.
export function openSettled<Row extends DeletedRow>(state: Deletions<Row>): Deletions<Row> {
	return {...state, settling: Option.none()}
}
