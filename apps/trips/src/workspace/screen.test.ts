import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {Dialog, afterLoss, failedDelete} from './screen.ts'

import {Flight, FlightId, Place} from '#flights/contract.ts'
import {dayRoute, home} from '#itinerary/contract.ts'

const TIMED_OUT = 'Trips didn’t answer in time.'

it('names every failed delete in one message, each distinct reason once', () => {
	const first = failedDelete(Option.none(), 'FR 206', TIMED_OUT)
	assert.deepStrictEqual([first.title, first.text], ['Couldn’t delete FR 206', TIMED_OUT])

	const second = failedDelete(Option.some(first), 'FR 207', TIMED_OUT)
	assert.deepStrictEqual(second.failed, ['FR 206', 'FR 207'])
	assert.deepStrictEqual([second.title, second.text], ['Couldn’t delete FR 206 and FR 207', TIMED_OUT])

	const third = failedDelete(Option.some(second), 'SA 501', 'The train is gone.')
	assert.deepStrictEqual(
		[third.title, third.text],
		['Couldn’t delete FR 206, FR 207, and SA 501', `${TIMED_OUT} The train is gone.`]
	)
})

it('starts a new message when the dialog on show is the delete question, not a failure', () => {
	const asked = Dialog.cases.Delete.make({id: FlightId.make('00000000-0000-4000-8000-000000000001'), name: 'FR 206'})
	assert.deepStrictEqual(failedDelete(Option.some(asked), 'FR 207', TIMED_OUT).failed, ['FR 207'])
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

it('keeps a day open on its other train when the train it was opened by goes, then opens the next trip, the one before, and home', () => {
	const first = train(1, 'UD', 'VE', '2026-11-25T07:00:00Z')
	const second = train(2, 'VE', 'BO', '2026-11-25T09:00:00Z')
	const later = train(3, 'BO', 'FI', '2026-11-28T09:00:00Z')
	const last = train(4, 'FI', 'BO', '2026-12-02T09:00:00Z')
	// The board lists the coming trips before the travelled ones, so the order given never decides.
	const before = [later, last, second, first]
	assert.deepStrictEqual(afterLoss(before, [later, last, second], first.id, NOW), dayRoute(second.id))
	assert.deepStrictEqual(afterLoss([later, last, first], [last, first], later.id, NOW), dayRoute(last.id))
	assert.deepStrictEqual(afterLoss([first, later], [first], later.id, NOW), dayRoute(first.id))
	assert.deepStrictEqual(afterLoss([first], [], first.id, NOW), home)
	// One Trips no longer lists is never opened in its place.
	const old = train(5, 'UD', 'VE', '2026-10-10T07:00:00Z')
	assert.deepStrictEqual(afterLoss([old, first], [old], first.id, NOW), home)
})
