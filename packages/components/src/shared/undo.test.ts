import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

import {
	NO_DELETIONS,
	deleteAnswered,
	deleteRow,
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
	assert.deepStrictEqual([undone.opens, undone.restore], [Option.some({id: 'b'}), true])
	assert.deepStrictEqual(ids(shownRows(undone.deletions, without)), ['a', 'b', 'c'])
	assert.deepStrictEqual(offeredUndo(undone.deletions), Option.none())

	// The list may have it before the reply does, or after.
	const after = undoAnswered(undone.deletions, {attempt: left.attempt, failed: false, listed: without})
	assert.deepStrictEqual(ids(shownRows(after, without)), ['a', 'b', 'c'])
	assert.deepStrictEqual(rowsRead(after, LISTED).items, [])
	assert.deepStrictEqual(
		undoAnswered(undone.deletions, {attempt: left.attempt, failed: false, listed: LISTED}).items,
		[]
	)
	// An Undo that failed takes it away again.
	const failed = undoAnswered(undone.deletions, {attempt: left.attempt, failed: true, listed: LISTED})
	assert.deepStrictEqual(ids(shownRows(failed, LISTED)), ['a', 'c'])
})

it('asks for an unanswered delete back only once it lands', () => {
	const left = deleted(none, 'a', {})
	const undone = Option.getOrThrow(undoDelete(left.deletions))
	assert.isFalse(undone.restore)
	assert.deepStrictEqual(ids(shownRows(undone.deletions, LISTED)), ['a', 'b', 'c'])
	const answered = deleteAnswered(undone.deletions, {attempt: left.attempt, failed: false})
	assert.deepStrictEqual(answered.restore, Option.some({id: 'a'}))
	// One that failed left nothing to bring back.
	const failed = deleteAnswered(undone.deletions, {attempt: left.attempt, failed: true})
	assert.deepStrictEqual([failed.restore, failed.deletions.items], [Option.none(), []])
})

it('brings a row back when its delete fails, and answers only the delete that asked', () => {
	const left = deleted(none, 'b', {})
	const failed = deleteAnswered(left.deletions, {attempt: left.attempt, failed: true}).deletions
	assert.deepStrictEqual([ids(shownRows(failed, LISTED)), offeredUndo(failed)], [['a', 'b', 'c'], Option.none()])

	const second = deleted(left.deletions, 'c', {listed: shownRows(left.deletions, LISTED)})
	assert.deepStrictEqual(undoExpired(second.deletions, left.attempt).offered, Option.some(second.attempt))
	assert.deepStrictEqual(undoExpired(second.deletions, second.attempt).offered, Option.none())
})
