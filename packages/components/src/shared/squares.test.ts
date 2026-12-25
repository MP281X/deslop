import {assert, it} from '@effect/vitest'

import {Array, Option, String} from 'effect'

import {Squares, daySquares, levelOf, usualRuns, weekFrom} from './squares.ts'

const FROM = weekFrom(10_000)

function squares(from: number, first: string, second = first) {
	return Squares.make({from, rows: {first, second}})
}

it('sends only what follows the oldest square that changed, and joins it to the same week', () => {
	const week = String.repeat('3', 669)
	const before = squares(FROM, week)
	// The square under way got brighter, and another quarter began.
	const same = squares(FROM, `${String.slice(week, 1)}50`, `${week}0`)
	const sent = Squares.since(Option.some(before), same)
	assert.deepStrictEqual(sent, squares(FROM + 668, '50', '30'))
	assert.deepStrictEqual(Squares.joined(Option.some(before), sent), same)
	// Nothing changed: nothing is sent, and the week stays.
	const none = Squares.since(Option.some(same), same)
	assert.deepStrictEqual(none.rows, {first: '', second: ''})
	assert.deepStrictEqual(Squares.joined(Option.some(same), none), same)
	assert.deepStrictEqual(Squares.since(Option.none(), same), same)
})

it('drops the oldest hour as a new one begins', () => {
	const before = squares(FROM, `!!!!${String.repeat('2', 668)}`)
	const after = squares(FROM + 4, `${String.repeat('2', 668)}0`)
	const sent = Squares.since(Option.some(before), after)
	assert.deepStrictEqual(sent, squares(FROM + 672, '0'))
	assert.deepStrictEqual(Squares.joined(Option.some(before), sent), after)
})

it('sends a whole week again when its oldest square changed, as a failure told late does', () => {
	const before = squares(FROM, String.repeat('2', 672))
	const after = squares(FROM, `!${String.repeat('2', 671)}`)
	const sent = Squares.since(Option.some(before), after)
	assert.deepStrictEqual(sent, after)
	assert.deepStrictEqual(Squares.joined(Option.some(before), sent), after)
})

it('brightens with what ran, and never leaves a quarter with a run as dark as an empty one', () => {
	assert.deepStrictEqual(
		Array.map([0, 1, 100, 600, 9000], runs => levelOf(runs, 100)),
		['0', '1', '3', '8', '8']
	)
})

it('tells the usual by whole days, so the day under way dims none of them', () => {
	const days = Array.makeBy(192, at => (at % 2 === 0 ? 10 : 0))
	assert.strictEqual(usualRuns([...days, 900, 900, 900], 96), 10)
	assert.strictEqual(usualRuns([4, 0, 4], 96), 4)
	assert.strictEqual(usualRuns([0, 0], 96), 1)
})

it('makes one square of each of the last 24 hours, failed when any quarter of it was', () => {
	assert.deepStrictEqual(daySquares(`${String.repeat('1', 656)}....024100!08000`), [
		...Array.replicate('1', 20),
		'.',
		'4',
		'!',
		'8'
	])
	// The hour under way holds only its own quarters.
	assert.deepStrictEqual(daySquares(`${String.repeat('1', 664)}!00080`), [...Array.replicate('1', 22), '!', '8'])
})

it('counts the days back to the oldest square of any row', () => {
	const none = String.repeat('.', 672)
	assert.strictEqual(Squares.days(squares(FROM, none)), 1)
	assert.strictEqual(Squares.days(squares(FROM, none, `${String.repeat('.', 480)}0${String.repeat('.', 191)}`)), 2)
	assert.strictEqual(Squares.days(squares(FROM, none, `${String.repeat('.', 479)}${String.repeat('0', 193)}`)), 3)
	assert.strictEqual(Squares.days(squares(FROM, `0${String.repeat('.', 671)}`, none)), 7)
})
