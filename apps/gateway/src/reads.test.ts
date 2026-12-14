import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {completeConnect, periodOf} from './reads.ts'

import {ServerId} from '#connections/contract.ts'
import {ConnectReturn} from '#grants/contract.ts'

it('ends pending Connect without adding a result or navigation on a cached page restore', () => {
	assert.deepStrictEqual(completeConnect(Option.none()), {
		route: Option.none(),
		state: {busy: false, connectFeedback: Option.none()}
	})
})

it('keeps the original range and server on a native return, but never publishes a superseded result', () => {
	const connection = ServerId.make('alpha')
	const route = Option.getOrThrow(
		completeConnect(Option.some(ConnectReturn.make({connection, outcome: 'connected', period: '7d'}))).route
	)
	assert.strictEqual(periodOf(route), '7d')
	assert.deepStrictEqual(route.search, {
		connection: Option.some(connection),
		key: Option.none(),
		outcome: Option.some('connected' as const),
		period: Option.some('7d' as const),
		server: Option.none()
	})
	assert.isTrue(
		Option.isNone(
			completeConnect(Option.some(ConnectReturn.make({connection, outcome: 'superseded', period: '7d'}))).route
		)
	)
})
