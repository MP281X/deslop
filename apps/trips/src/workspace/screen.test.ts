import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {afterLoss, failedWrite} from './screen.ts'

import {Flight, FlightId, Place} from '#flights/contract.ts'
import {dayRoute, home} from '#itinerary/contract.ts'

const TIMED_OUT = 'Trips didn’t answer in time.'

it('names every failed delete in one message, each distinct reason once', () => {
	const first = failedWrite(Option.none(), {name: 'FR 206', reason: TIMED_OUT, undo: false})
	assert.deepStrictEqual([first.title, first.text], ['Couldn’t delete FR 206', TIMED_OUT])

	const second = failedWrite(Option.some(first), {name: 'FR 207', reason: TIMED_OUT, undo: false})
	assert.deepStrictEqual(second.failed, ['FR 206', 'FR 207'])
	assert.deepStrictEqual([second.title, second.text], ['Couldn’t delete FR 206 and FR 207', TIMED_OUT])

	const third = failedWrite(Option.some(second), {name: 'SA 501', reason: 'The train is gone.', undo: false})
	assert.deepStrictEqual(
		[third.title, third.text],
		['Couldn’t delete FR 206, FR 207, and SA 501', `${TIMED_OUT} The train is gone.`]
	)

	// An Undo that failed starts a message of its own.
	const undo = failedWrite(Option.some(third), {name: 'FR 206', reason: TIMED_OUT, undo: true})
	assert.deepStrictEqual([undo.title, undo.failed], ['Couldn’t bring back FR 206', ['FR 206']])
})

const NOW = DateTime.makeUnsafe('2026-11-24T09:00:00Z')

function station(name: string) {
	return Schema.decodeSync(Place)({city: name, code: name, name, timeZone: 'UTC'})
}

function train(n: number, from: string, to: string, departs: string) {
	const start = DateTime.makeUnsafe(departs)
	return Flight.make({
		airline: 'Trenitalia',
		airlineCode: 'FR',
		arrives: DateTime.add(start, {minutes: 90}),
		boardingAt: Option.none(),
		departs: start,
		from: station(from),
		id: FlightId.make(`00000000-0000-4000-8000-00000000000${n}`),
		live: Option.none(),
		mode: 'train',
		number: `${9400 + n}`,
		to: station(to),
		travellers: []
	})
}

it('keeps a day open on its other train when the train it was opened by goes, else goes home', () => {
	const first = train(1, 'UD', 'VE', '2026-11-25T07:00:00Z')
	const second = train(2, 'VE', 'BO', '2026-11-25T09:00:00Z')
	const later = train(3, 'BO', 'FI', '2026-11-28T09:00:00Z')
	const last = train(4, 'FI', 'BO', '2026-12-02T09:00:00Z')
	// The board lists the coming trips before the travelled ones, so the order given never decides.
	const before = [later, last, second, first]
	assert.deepStrictEqual(afterLoss(before, [later, last, second], first.id, NOW), dayRoute(second.id))
	assert.deepStrictEqual(afterLoss([later, last, first], [last, first], later.id, NOW), home)
})
