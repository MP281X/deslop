import {assert, it} from '@effect/vitest'

import {Cause, DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason, DEVELOPER, UserId} from '@deslop/runtime/shared/auth'

import {AuthRoute} from '#reads'

import {accessState, leaveGone, returnAfter, sameSessionOwner, signed} from './screen.ts'
import type {AccountRead} from './screen.ts'

import {SignedAccount} from '#identity/contract.ts'
import {Person} from '#people/contract.ts'
import type {Role} from '#people/contract.ts'

function accountOf(role: Role, id = DEVELOPER.id) {
	return SignedAccount.make({
		admin: DEVELOPER.admin,
		fullName: Option.none(),
		id,
		name: DEVELOPER.name,
		role,
		signOut: true
	})
}

const viewer = accountOf('Admin')
const permitted: AccountRead = AsyncResult.success(Option.some(viewer))

it('keeps the signed-in account on an outage but returns to sign-in on refusal', () => {
	const previousSuccess = Option.some(permitted)
	const outage = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})),
		{previousSuccess}
	)
	const refusal = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
		{previousSuccess}
	)
	assert.deepStrictEqual(signed(outage), Option.some(viewer))
	assert.isTrue(Option.isNone(signed(refusal)))
	assert.strictEqual(accessState(refusal, Option.none()), 'sign-in')
})

it('keeps the sessions read for the same person only while both reads let them in', () => {
	const waiting = accountOf('Waiting')
	assert.isTrue(sameSessionOwner(Option.some(viewer), Option.some(viewer)))
	assert.isFalse(sameSessionOwner(Option.some(viewer), Option.some(waiting)))
	assert.isFalse(sameSessionOwner(Option.some(waiting), Option.some(viewer)))
	assert.isFalse(sameSessionOwner(Option.some(viewer), Option.some(accountOf('Admin', UserId.make('github:2')))))
	assert.isFalse(sameSessionOwner(Option.none(), Option.some(viewer)))
})

it('sends him back to the app that asked only once he is in', () => {
	const asked = AuthRoute.Home({search: {next: Option.some('https://stash.example.test/')}})
	assert.lengthOf(returnAfter(asked, permitted), 1)
	assert.deepStrictEqual(returnAfter(asked, AsyncResult.success(Option.some(accountOf('Waiting')))), [])
	assert.deepStrictEqual(returnAfter(asked, AsyncResult.success(Option.none())), [])
	assert.deepStrictEqual(returnAfter(AuthRoute.Home({search: {}}), permitted), [])
})

it('leaves a person’s page only when Auth answers without them, not on the saved copy that omits people waiting to join', () => {
	const waiting = UserId.make('tailnet:waiting')
	const route = AuthRoute.Home({
		search: {
			error: Option.none(),
			next: Option.none(),
			page: Option.some('people'),
			person: Option.some(waiting),
			range: Option.none(),
			session: Option.none()
		}
	})
	const member = Person.make({
		admin: false,
		fullName: Option.none(),
		id: UserId.make('tailnet:member'),
		name: 'member',
		requestedAt: Option.none(),
		role: 'Member',
		since: Option.none()
	})
	assert.deepStrictEqual(
		leaveGone(route, {people: savedRead([member], DateTime.makeUnsafe(0), {waiting: true})}, DEVELOPER.id),
		[]
	)
	assert.strictEqual(leaveGone(route, {people: AsyncResult.success([member])}, DEVELOPER.id).length, 1)
})
