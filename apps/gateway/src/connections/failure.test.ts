import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {FailureReason, UpstreamError, UpstreamExchangeError} from './contract.ts'
import {connectionFailure, describe} from './failure.ts'

it('reads a failure by its fixed reason, however deep its cause lies', () => {
	const timeout = UpstreamExchangeError.make({
		expired: false,
		reason: FailureReason.cases.Timeout.make({}),
		unauthorized: false,
		uncertain: false
	})
	assert.deepStrictEqual(describe(timeout), FailureReason.cases.Timeout.make({}))
	const wrapped = connectionFailure('Discovery')(timeout)
	assert.strictEqual(connectionFailure('Outer')(wrapped), wrapped)
	assert.deepStrictEqual(describe(wrapped), FailureReason.cases.Timeout.make({}))
	assert.deepStrictEqual(
		describe(UpstreamError.make({cause: UpstreamError.make({cause: {code: 'ECONNREFUSED'}})})),
		FailureReason.cases.Refused.make({})
	)
	assert.deepStrictEqual(
		describe(AuthError.make({cause: Option.none(), message: 'down', reason: AuthReason.cases.Unavailable.make({})})),
		FailureReason.cases.Unavailable.make({})
	)
	assert.deepStrictEqual(describe(UpstreamError.make({cause: {code: 'EOTHER'}})), FailureReason.cases.Unknown.make({}))
})

it('gives up on a cause chain deeper than it follows', () => {
	assert.deepStrictEqual(
		describe(
			Array.reduce(Array.range(1, 10), UpstreamError.make({cause: {code: 'ECONNREFUSED'}}), cause =>
				UpstreamError.make({cause})
			)
		),
		FailureReason.cases.Unknown.make({})
	)
})

it('keeps an error code a failure carries and marks any other as unavailable', () => {
	const kept = connectionFailure('Cannot connect this MCP')(
		AuthError.make({cause: Option.none(), message: 'secret-token-in-body', reason: AuthReason.cases.Refused.make({})})
	)
	assert.strictEqual(kept.reason._tag, 'Refused')
	assert.strictEqual(connectionFailure('Cannot add')(UpstreamError.make({cause: 'boom'})).reason._tag, 'Unavailable')
})
