import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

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
	undoExpired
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
	// The one Undo takes back the latest.
	assert.deepStrictEqual(
		Option.map(offeredUndo(last.deletions), item => item.row.id),
		Option.some('c')
	)
})

it('puts an undone row back in its place and opens it, before the server or the list has it', () => {
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const left = deleted(none, 'b', {open: 'b'})
	const undone = Option.getOrThrow(
		undoDelete(rowsRead(deleteAnswered(left.deletions, {attempt: left.attempt, failed: false}).deletions, without))
	)
	assert.deepStrictEqual(undone.opens, Option.some({id: 'b'}))
	assert.deepStrictEqual(ids(shownRows(undone.deletions, without)), ['a', 'b', 'c'])
	assert.deepStrictEqual(offeredUndo(undone.deletions), Option.none())

	// The list may have it before the reply does, or after.
	const after = undoAnswered(undone.deletions, {attempt: left.attempt, failed: false, listed: without}).deletions
	assert.deepStrictEqual(ids(shownRows(after, without)), ['a', 'b', 'c'])
	assert.deepStrictEqual(rowsRead(after, LISTED).items, [])
	assert.deepStrictEqual(
		undoAnswered(undone.deletions, {attempt: left.attempt, failed: false, listed: LISTED}).deletions.items,
		[]
	)
	// One that failed leaves it to the list: away while the list lacks it, there if the list has it after all.
	const failed = undoAnswered(undone.deletions, {attempt: left.attempt, failed: true, listed: without}).deletions
	assert.deepStrictEqual(
		[ids(shownRows(failed, without)), ids(shownRows(failed, LISTED))],
		[
			['a', 'c'],
			['a', 'b', 'c']
		]
	)
})

it('asks again for an undone delete once it answers, whatever it says and whichever answer comes first', () => {
	const left = deleted(none, 'a', {})
	const undone = Option.getOrThrow(undoDelete(left.deletions)).deletions
	assert.deepStrictEqual(ids(shownRows(undone, LISTED)), ['a', 'b', 'c'])
	assert.isTrue(isDeleting(undone))
	// The Undo's own answer first: the delete may still be on its way.
	const early = undoAnswered(undone, {attempt: left.attempt, failed: true, listed: LISTED})
	assert.deepStrictEqual([early.deletions, early.failed], [undone, false])
	for (const failed of [false, true]) {
		const answered = deleteAnswered(undone, {attempt: left.attempt, failed})
		assert.deepStrictEqual(answered.restore, Option.some({id: 'a'}))
		assert.deepStrictEqual(ids(shownRows(answered.deletions, LISTED)), ['a', 'b', 'c'])
	}
})

it('takes the list for the answer of a delete whose own was lost', () => {
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const left = deleted(none, 'b', {})
	const landed = rowsRead(left.deletions, without)
	assert.isFalse(isDeleting(landed))
	const lost = deleteAnswered(landed, {attempt: left.attempt, failed: true})
	assert.deepStrictEqual([lost.failed, lost.restore], [false, Option.none()])
	assert.isTrue(Option.isSome(offeredUndo(lost.deletions)))
	// Its offer over, it is let go, and seen again if saved again, however late its answer.
	const over = undoExpired(landed, left.attempt)
	const late = deleteAnswered(over, {attempt: left.attempt, failed: false}).deletions
	assert.deepStrictEqual(ids(shownRows(rowsRead(late, LISTED), LISTED)), ['a', 'b', 'c'])
	const slow = deleteAnswered(undoExpired(left.deletions, left.attempt), {attempt: left.attempt, failed: false})
	assert.deepStrictEqual(slow.deletions.items, [])
})

it('shows a deleted item that came back from elsewhere, such as a link saved again', () => {
	const left = deleted(none, 'b', {})
	const answered = deleteAnswered(left.deletions, {attempt: left.attempt, failed: false}).deletions
	// A list read before the delete landed still has it: hidden.
	const stale = rowsRead(answered, LISTED)
	assert.deepStrictEqual(ids(shownRows(stale, LISTED)), ['a', 'c'])
	const without = Array.filter(LISTED, row => row.id !== 'b')
	const back = rowsRead(rowsRead(stale, without), LISTED)
	assert.deepStrictEqual(ids(shownRows(back, LISTED)), ['a', 'b', 'c'])
	assert.deepStrictEqual(offeredUndo(back), Option.none())
	// Once the offer ran out, the list alone says.
	assert.deepStrictEqual(ids(shownRows(undoExpired(stale, left.attempt), LISTED)), ['a', 'b', 'c'])
})

it('brings a row back when its delete fails, and answers only the delete that asked', () => {
	const left = deleted(none, 'b', {})
	const failed = deleteAnswered(left.deletions, {attempt: left.attempt, failed: true})
	assert.deepStrictEqual(ids(shownRows(failed.deletions, LISTED)), ['a', 'b', 'c'])
	// It may have landed all the same, so the server is asked for it.
	assert.deepStrictEqual([failed.failed, failed.restore], [true, Option.some({id: 'b'})])
	assert.deepStrictEqual(offeredUndo(failed.deletions), Option.none())

	const second = deleted(left.deletions, 'c', {listed: shownRows(left.deletions, LISTED)})
	assert.deepStrictEqual(undoExpired(second.deletions, left.attempt).offered, Option.some(second.attempt))
	assert.deepStrictEqual(undoExpired(second.deletions, second.attempt).offered, Option.none())
})
