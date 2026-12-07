import {assert, it} from '@effect/vitest'

import {Cause, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason, DEVELOPER, UserId} from '@deslop/runtime/shared/auth'

import {AuthRoute} from '#reads'

import {accessState, returnAfter, sameSessionOwner, signed} from './screen.ts'
import type {AccountRead} from './screen.ts'

const viewer = {...DEVELOPER, fullName: Option.none(), role: 'Admin', signOut: true} as const
const permitted: AccountRead = AsyncResult.success(Option.some(viewer))

it('keeps the signed-in account on an outage but returns to sign-in on refusal', () => {
	const previousSuccess = Option.some(permitted)
	const outage = AsyncResult.failure(
		Cause.fail(
			AuthError.make({cause: Option.none(), message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})
		),
		{previousSuccess}
	)
	const refusal = AsyncResult.failure(
		Cause.fail(AuthError.make({cause: Option.none(), message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
		{previousSuccess}
	)
	assert.deepStrictEqual(signed(outage), Option.some(viewer))
	assert.isTrue(Option.isNone(signed(refusal)))
	assert.strictEqual(accessState(refusal, Option.none()), 'sign-in')
})

it('keeps the sessions read for the same person only while both reads let them in', () => {
	const waiting = {...viewer, role: 'Waiting'} as const
	assert.isTrue(sameSessionOwner(Option.some(viewer), Option.some(viewer)))
	assert.isFalse(sameSessionOwner(Option.some(viewer), Option.some(waiting)))
	assert.isFalse(sameSessionOwner(Option.some(waiting), Option.some(viewer)))
	assert.isFalse(sameSessionOwner(Option.some(viewer), Option.some({...viewer, id: UserId.make('github:2')})))
	assert.isFalse(sameSessionOwner(Option.none(), Option.some(viewer)))
})

it('sends him back to the app that asked only once he is in', () => {
	const asked = AuthRoute.Home({search: {next: Option.some('https://stash.example.test/')}})
	assert.lengthOf(returnAfter(asked, permitted), 1)
	assert.deepStrictEqual(returnAfter(asked, AsyncResult.success(Option.some({...viewer, role: 'Waiting'}))), [])
	assert.deepStrictEqual(returnAfter(asked, AsyncResult.success(Option.none())), [])
	assert.deepStrictEqual(returnAfter(AuthRoute.Home({search: {}}), permitted), [])
})
