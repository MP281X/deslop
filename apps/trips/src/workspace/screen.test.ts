import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {Dialog, failedDelete} from './screen.ts'

import {FlightId} from '#flights/contract.ts'

const TIMED_OUT = 'Trips didn’t answer in time.'

it('names every failed delete in one message, each distinct reason once', () => {
	const first = failedDelete(Option.none(), 'FR 206', TIMED_OUT)
	assert.deepStrictEqual([first.title, first.text], ['Couldn’t Delete FR 206', TIMED_OUT])

	const second = failedDelete(Option.some(first), 'FR 207', TIMED_OUT)
	assert.deepStrictEqual(second.failed, ['FR 206', 'FR 207'])
	assert.deepStrictEqual([second.title, second.text], ['Couldn’t Delete FR 206 and FR 207', TIMED_OUT])

	const third = failedDelete(Option.some(second), 'SA 501', 'The leg is gone.')
	assert.deepStrictEqual(
		[third.title, third.text],
		['Couldn’t Delete FR 206, FR 207, and SA 501', `${TIMED_OUT} The leg is gone.`]
	)
})

it('starts a new message when the dialog on show is the delete question, not a failure', () => {
	const asked = Dialog.cases.Delete.make({
		id: FlightId.make('00000000-0000-4000-8000-000000000001'),
		name: 'FR 206',
		pending: false
	})
	assert.deepStrictEqual(failedDelete(Option.some(asked), 'FR 207', TIMED_OUT).failed, ['FR 207'])
})
