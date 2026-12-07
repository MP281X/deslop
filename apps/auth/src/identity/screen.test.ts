import {assert, it} from '@effect/vitest'

import {Cause, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, DEVELOPER} from '@deslop/runtime/shared/auth'

import {accessState, signed} from './screen.ts'
import type {AccountRead} from './screen.ts'

const viewer = {...DEVELOPER, fullName: Option.none(), role: 'Admin', signOut: true} as const
const permitted: AccountRead = AsyncResult.success(Option.some(viewer))

it('keeps the signed-in account on an outage but returns to sign-in on refusal', () => {
	const previousSuccess = Option.some(permitted)
	const outage = AsyncResult.failure(
		Cause.fail(
			AuthError.make({cause: Option.none(), error: Option.some('temporarily_unavailable'), message: 'Unavailable'})
		),
		{previousSuccess}
	)
	const refusal = AsyncResult.failure(
		Cause.fail(AuthError.make({cause: Option.none(), error: Option.some('access_denied'), message: 'Refused'})),
		{previousSuccess}
	)
	assert.deepStrictEqual(signed(outage), Option.some(viewer))
	assert.isTrue(Option.isNone(signed(refusal)))
	assert.strictEqual(accessState(refusal, Option.none()), 'sign-in')
})
