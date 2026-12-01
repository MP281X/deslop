import {assert, it} from '@effect/vitest'

import {completeConnect, periodOf} from './reads.ts'

import {ServerId} from '#connections/contract.ts'

it('ends pending Connect without adding a result or navigation on a cached page restore', () => {
	assert.deepStrictEqual(completeConnect(), {route: undefined, state: {busy: false, connectFeedback: undefined}})
})

it('keeps the original range and server on a native return, but never publishes a superseded result', () => {
	const connection = ServerId.make('alpha')
	const complete = completeConnect({connection, outcome: 'connected', period: '7d'})
	assert.isDefined(complete.route)
	assert.strictEqual(periodOf(complete.route), '7d')
	assert.deepStrictEqual(complete.route.search, {connection, outcome: 'connected', period: '7d'})
	assert.isUndefined(completeConnect({connection, outcome: 'superseded', period: '7d'}).route)
})
