import {assert, it} from '@effect/vitest'

import {Array, Function, HashSet, Number, Option, Struct, pipe} from 'effect'

import {
	NO_DELETIONS,
	deleteAnswered,
	deleteRow,
	isDeleting,
	offeredUndo,
	openAfterDelete,
	openSettled,
	rowsRead,
	shownRows,
	undoAnswered,
	undoDelete,
	undoExpired,
	undoLeft,
	undoRow
} from './undo.ts'
import type {Deletions} from './undo.ts'

const LISTED = [{id: 'a'}, {id: 'b'}, {id: 'c'}] as const

type Row = {readonly id: string}

const none: Deletions<Row> = NO_DELETIONS

function ids(shown: readonly Row[]) {
	return Array.map(shown, Struct.get('id'))
}

function deleted(
	state: Deletions<Row>,
	id: string,
	options: {readonly listed?: readonly Row[]; readonly open?: string}
) {
	return Option.getOrThrow(
		deleteRow(state, {id, open: Option.fromUndefinedOr(options.open), rows: options.listed ?? LISTED})
	)
}

// Undo as pressed on the offer shown.
function undoOffered(state: Deletions<Row>) {
	return Option.flatMap(offeredUndo(state), offer => undoDelete(state, offer.attempt))
}

function offeredIds(state: Deletions<Row>) {
	return Option.match(offeredUndo(state), {
		onNone: Array.empty<string>,
		onSome: offer => Array.map(offer.items, item => item.row.id)
	})
}

it('opens the next item, then the previous, then none', () => {
	assert.deepStrictEqual(openAfterDelete(LISTED, 'b'), Option.some({id: 'c'}))
	assert.deepStrictEqual(openAfterDelete(LISTED, 'c'), Option.some({id: 'b'}))
	assert.deepStrictEqual(openAfterDelete([{id: 'a'}], 'a'), Option.none())
})

it('hides a row at the tap, moves only when it was open, and ignores Delete until the new item is on screen', () => {
	const swiped = deleted(none, 'a', {open: 'b'})
	assert.deepStrictEqual([ids(shownRows(swiped.deletions, LISTED)), swiped.opens], [['b', 'c'], Option.none()])

	const open = deleted(none, 'b', {open: 'b'})
	assert.deepStrictEqual(open.opens, Option.some(Option.some({id: 'c'})))
	const again = {id: 'c', open: Option.some('c'), rows: shownRows(open.deletions, LISTED)}
	assert.deepStrictEqual(deleteRow(open.deletions, again), Option.none())
	const last = Option.getOrThrow(deleteRow(openSettled(open.deletions), again))
	assert.deepStrictEqual(last.opens, Option.some(Option.some({id: 'a'})))
	// The one Undo takes back both, and opens the first of them.
	assert.deepStrictEqual(offeredIds(last.deletions), ['b', 'c'])
	assert.deepStrictEqual(Option.getOrThrow(undoOffered(last.deletions)).opens, Option.some({id: 'b'}))
})

it('puts an undone row back in its place and opens it, before the server or the list has it', () => {
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const left = deleted(none, 'b', {open: 'b'})
	const undone = Option.getOrThrow(
		undoOffered(
			rowsRead(deleteAnswered(left.deletions, {attempt: left.attempt, failure: Option.none()}).deletions, without)
		)
	)
	assert.deepStrictEqual(undone.opens, Option.some({id: 'b'}))
	assert.deepStrictEqual(ids(shownRows(undone.deletions, without)), ['a', 'b', 'c'])
	assert.deepStrictEqual(offeredUndo(undone.deletions), Option.none())

	// The list may have it before the reply does, or after.
	const after = undoAnswered(undone.deletions, {
		attempt: left.attempt,
		failure: Option.none(),
		listed: without
	}).deletions
	assert.deepStrictEqual(ids(shownRows(after, without)), ['a', 'b', 'c'])
	assert.deepStrictEqual(rowsRead(after, LISTED).items, [])
	assert.deepStrictEqual(
		undoAnswered(undone.deletions, {attempt: left.attempt, failure: Option.none(), listed: LISTED}).deletions.items,
		[]
	)
	// One that failed takes it away again and offers Undo once more; the list may have it after all.
	const failed = undoAnswered(undone.deletions, {
		attempt: left.attempt,
		failure: Option.some('unsent'),
		listed: without
	})
	assert.isTrue(failed.failed)
	assert.deepStrictEqual(ids(shownRows(failed.deletions, without)), ['a', 'c'])
	assert.deepStrictEqual(failed.deletions.offered, [left.attempt])
	assert.deepStrictEqual(ids(shownRows(rowsRead(failed.deletions, LISTED), LISTED)), ['a', 'b', 'c'])
})

it('lets nothing a delete answers change its Undo', () => {
	const left = deleted(none, 'a', {})
	const undone = Option.getOrThrow(undoOffered(left.deletions)).deletions
	assert.deepStrictEqual(ids(shownRows(undone, LISTED)), ['a', 'b', 'c'])
	assert.isTrue(isDeleting(undone))
	for (const answer of [
		{failure: Option.none()},
		{failure: Option.some('refused' as const)},
		{failure: Option.some('unsure' as const)}
	]) {
		assert.deepStrictEqual(deleteAnswered(undone, {attempt: left.attempt, ...answer}), {
			deletions: undone,
			failed: false
		})
	}
	const back = undoAnswered(undone, {attempt: left.attempt, failure: Option.none(), listed: LISTED}).deletions
	assert.deepStrictEqual([back.items, isDeleting(back)], [[], false])
})

it('lets go of an undone row once the list had it back, whatever is deleted elsewhere since', () => {
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const left = deleted(none, 'b', {})
	const undone = Option.getOrThrow(undoOffered(rowsRead(left.deletions, without))).deletions
	const back = rowsRead(undone, LISTED)
	assert.deepStrictEqual([back.items, isDeleting(back)], [[], false])
	for (const failure of [Option.none(), Option.some('unsure' as const)]) {
		const late = undoAnswered(back, {attempt: left.attempt, failure, listed: without})
		assert.isFalse(late.failed)
		assert.deepStrictEqual(ids(shownRows(late.deletions, without)), ['a', 'c'])
	}
})

it('takes the list for the answer of a delete whose own was lost', () => {
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const left = deleted(none, 'b', {})
	const landed = rowsRead(left.deletions, without)
	assert.isFalse(isDeleting(landed))
	const lost = deleteAnswered(landed, {attempt: left.attempt, failure: Option.some('unsure' as const)})
	assert.isFalse(lost.failed)
	assert.isTrue(Option.isSome(offeredUndo(lost.deletions)))
	// Its offer over, it is let go, and seen again if saved again, however late its answer.
	const over = undoExpired(landed, left.attempt)
	const late = deleteAnswered(over, {attempt: left.attempt, failure: Option.none()}).deletions
	assert.deepStrictEqual(ids(shownRows(rowsRead(late, LISTED), LISTED)), ['a', 'b', 'c'])
	const slow = deleteAnswered(undoExpired(left.deletions, left.attempt), {
		attempt: left.attempt,
		failure: Option.none()
	})
	// Landed late, with the list still the one from before: away until the next.
	assert.deepStrictEqual(ids(shownRows(slow.deletions, LISTED)), ['a', 'c'])
	assert.deepStrictEqual(rowsRead(slow.deletions, without).items, [])
})

it('keeps a deleted row away past its offer until a list was read since, such as with the connection lost', () => {
	const left = deleted(none, 'b', {})
	const answered = deleteAnswered(left.deletions, {attempt: left.attempt, failure: Option.none()}).deletions
	// The same list handed over again, as when the connection drops, is no news.
	const same = rowsRead(answered, LISTED, Function.constFalse)
	const over = undoExpired(same, left.attempt)
	assert.deepStrictEqual([ids(shownRows(over, LISTED)), over.offered], [['a', 'c'], []])
	assert.deepStrictEqual(ids(shownRows(rowsRead(over, LISTED), LISTED)), ['a', 'b', 'c'])
})

it('keeps a row away while Undo is offered, whatever a late list says, then lets the list decide', () => {
	const left = deleted(none, 'b', {})
	const answered = deleteAnswered(left.deletions, {attempt: left.attempt, failure: Option.none()}).deletions
	// A list read before the delete landed still has it: hidden. So does one that tells of an earlier delete and its Undo.
	const stale = rowsRead(answered, LISTED)
	assert.deepStrictEqual(ids(shownRows(stale, LISTED)), ['a', 'c'])
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const late = rowsRead(rowsRead(stale, without), LISTED)
	assert.deepStrictEqual(ids(shownRows(late, LISTED)), ['a', 'c'])
	assert.isTrue(Option.isSome(offeredUndo(late)))
	for (const state of [stale, late]) {
		assert.deepStrictEqual(ids(shownRows(undoExpired(state, left.attempt), LISTED)), ['a', 'b', 'c'])
	}
})

it('shows an undone row until the next list, which decides', () => {
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const left = deleted(none, 'b', {})
	const undone = Option.getOrThrow(undoOffered(rowsRead(left.deletions, without))).deletions
	const answered = undoAnswered(undone, {attempt: left.attempt, failure: Option.none(), listed: without}).deletions
	assert.deepStrictEqual(ids(shownRows(answered, without)), ['a', 'b', 'c'])
	// Deleted elsewhere since, it goes; and it can be deleted before a list tells of it.
	assert.deepStrictEqual(ids(shownRows(rowsRead(answered, without), without)), ['a', 'c'])
	assert.isTrue(Option.isSome(deleteRow(answered, {id: 'b', open: Option.none(), rows: shownRows(answered, without)})))
})

it('brings a row back when its delete changed nothing, and keeps Undo when it may have landed', () => {
	const left = deleted(none, 'b', {})
	const refused = deleteAnswered(left.deletions, {attempt: left.attempt, failure: Option.some('refused' as const)})
	assert.isTrue(refused.failed)
	assert.deepStrictEqual(ids(shownRows(refused.deletions, LISTED)), ['a', 'b', 'c'])
	assert.deepStrictEqual(offeredUndo(refused.deletions), Option.none())

	const unsure = deleteAnswered(left.deletions, {attempt: left.attempt, failure: Option.some('unsure' as const)})
	assert.isTrue(unsure.failed)
	assert.isTrue(Option.isSome(offeredUndo(unsure.deletions)))
	assert.deepStrictEqual(ids(shownRows(undoExpired(unsure.deletions, left.attempt), LISTED)), ['a', 'b', 'c'])
})

it('brings back an unsure delete with a later one, and offers no Undo the server refused', () => {
	const unsure = deleteAnswered(deleted(none, 'c', {}).deletions, {attempt: 1, failure: Option.some('unsure')})
	const second = deleted(unsure.deletions, 'b', {listed: shownRows(unsure.deletions, LISTED)}).deletions
	const undone = Option.getOrThrow(undoOffered(second)).deletions
	assert.deepStrictEqual(ids(shownRows(undone, LISTED)), ['a', 'b', 'c'])

	const gone = Array.filter(LISTED, row => row.id !== 'b')
	const refused = undoAnswered(undone, {attempt: 2, failure: Option.some('refused'), listed: gone})
	assert.isTrue(refused.failed)
	assert.deepStrictEqual(
		[ids(shownRows(refused.deletions, gone)), offeredUndo(refused.deletions)],
		[['a', 'c'], Option.none()]
	)
})

it('ignores Undo pressed on an offer a later delete joined', () => {
	const first = deleted(none, 'a', {})
	const second = deleted(first.deletions, 'b', {listed: shownRows(first.deletions, LISTED)})
	assert.deepStrictEqual(undoDelete(second.deletions, first.attempt), Option.none())
	assert.isTrue(Option.isSome(undoDelete(second.deletions, second.attempt)))
})

it('ignores Delete on a row until its Undo landed', () => {
	const undone = Option.getOrThrow(undoOffered(deleted(none, 'a', {}).deletions)).deletions
	const again = {id: 'a', open: Option.none(), rows: LISTED}
	assert.deepStrictEqual(deleteRow(undone, again), Option.none())
	const back = undoAnswered(undone, {attempt: 1, failure: Option.none(), listed: LISTED}).deletions
	assert.isTrue(Option.isSome(deleteRow(back, again)))
})

it('expires only the delete whose offer ran out', () => {
	const left = deleted(none, 'b', {})

	const second = deleted(left.deletions, 'c', {listed: shownRows(left.deletions, LISTED)})
	assert.deepStrictEqual(undoExpired(second.deletions, left.attempt).offered, [second.attempt])
	assert.deepStrictEqual(undoExpired(second.deletions, second.attempt).offered, [])
})

it('brings back all that was deleted while Undo stood, each in its place, whichever went first', () => {
	for (const order of [
		['a', 'b', 'c'],
		['c', 'b', 'a'],
		['b', 'a', 'd'],
		['b', 'c', 'a']
	]) {
		const all = [...LISTED, {id: 'd'}]
		const gone = Array.reduce(order, none, (state, id) => {
			const left = deleted(state, id, {listed: shownRows(state, all)})
			return deleteAnswered(left.deletions, {attempt: left.attempt, failure: Option.none()}).deletions
		})
		const left = HashSet.fromIterable(order)
		const kept = Array.filter(all, row => !HashSet.has(left, row.id))
		const read = rowsRead(gone, kept)
		assert.deepStrictEqual([ids(shownRows(read, kept)), offeredIds(read)], [ids(kept), order])
		const undone = Option.getOrThrow(undoOffered(read))
		assert.deepStrictEqual(
			Array.map(undone.undone, item => item.row.id),
			order
		)
		assert.deepStrictEqual(ids(shownRows(undone.deletions, kept)), ['a', 'b', 'c', 'd'])
		// The server brings them back one by one, and nothing moves meanwhile.
		const some = Array.filter(all, row => row.id === order[0] || !HashSet.has(left, row.id))
		assert.deepStrictEqual(ids(shownRows(rowsRead(undone.deletions, some), some)), ['a', 'b', 'c', 'd'])
	}
})

it('offers again each Undo that failed, with what was deleted since', () => {
	const first = deleted(none, 'a', {})
	const second = deleted(first.deletions, 'b', {listed: shownRows(first.deletions, LISTED)})
	const undone = Option.getOrThrow(undoOffered(second.deletions)).deletions
	const later = deleted(undone, 'c', {}).deletions
	const failed = Array.reduce<number, Deletions<Row>>(
		[second.attempt, first.attempt],
		later,
		(state, attempt) => undoAnswered(state, {attempt, failure: Option.some('unsent'), listed: []}).deletions
	)
	assert.deepStrictEqual(
		[offeredIds(failed), failed.offered],
		[
			['a', 'b', 'c'],
			[1, 2, 3]
		]
	)
	assert.deepStrictEqual(undoExpired(failed, 3).offered, [])
})

it('brings back one row alone, or takes it off the offer, and leaves the others on it', () => {
	const first = deleted(none, 'a', {open: 'a'})
	const both = deleted(openSettled(first.deletions), 'b', {listed: shownRows(first.deletions, LISTED)}).deletions
	const back = Option.getOrThrow(undoRow(both, 'b'))
	assert.deepStrictEqual([ids(shownRows(back.deletions, LISTED)), back.opens], [['b', 'c'], Option.none()])
	assert.deepStrictEqual(offeredIds(back.deletions), ['a'])
	assert.deepStrictEqual(undoRow(both, 'c'), Option.none())
	assert.deepStrictEqual(offeredIds(undoLeft(both, 2)), ['a'])
})

it('puts an undone row back by the order of the list, not of the screen', () => {
	const screen = [{id: 'c'}, {id: 'a'}, {id: 'b'}]
	const undone = pipe(
		deleteRow(none, {id: 'a', listed: LISTED, open: Option.none(), rows: screen}),
		Option.flatMap(gone => undoOffered(gone.deletions)),
		Option.getOrThrow
	).deletions
	assert.deepStrictEqual(
		ids(
			shownRows(
				undone,
				Array.filter(LISTED, row => row.id !== 'a')
			)
		),
		['a', 'b', 'c']
	)
})

it('takes back the last thirty of a longer run, as the server lets the older ones go', () => {
	const many = Array.makeBy(32, index => ({id: `${index}`}))
	const run = Array.reduce(many, none, (state, row, index) =>
		pipe(deleted(state, row.id, {listed: shownRows(state, many)}).deletions, gone =>
			rowsRead(
				deleteAnswered(gone, {attempt: gone.attempts, failure: Option.none()}).deletions,
				Array.drop(many, Number.increment(index))
			)
		)
	)
	const offered = offeredIds(run)
	assert.deepStrictEqual([offered.length, offered[0]], [30, '2'])
	assert.deepStrictEqual(ids(shownRows(Option.getOrThrow(undoOffered(run)).deletions, [])), offered)
})
