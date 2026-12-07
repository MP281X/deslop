import {assert, it} from '@effect/vitest'

import {Cause, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason, UserId} from '@deslop/runtime/shared/auth'

import {PeopleReadError, Person} from './contract.ts'
import {notice, personDetail} from './screen.ts'

it('a failed directory refresh keeps the permitted person but an actual refusal clears it', () => {
	const person = Person.make({
		admin: false,
		fullName: Option.none(),
		id: UserId.make('github:2'),
		name: 'waiting',
		requestedAt: Option.none(),
		role: 'Waiting',
		since: Option.none()
	})
	const previousSuccess = Option.some(AsyncResult.success([person]))
	const stale = personDetail(
		AsyncResult.failure(Cause.fail(PeopleReadError.make({cause: Option.none(), message: 'Cannot read people'})), {
			previousSuccess
		}),
		person.id,
		{account: [], signOut: []},
		Option.none()
	)
	assert.deepStrictEqual(
		Option.map(stale.detail.person, found => found.item.id),
		Option.some(person.id)
	)
	assert.deepStrictEqual(stale.detail.notes, [notice('Couldn’t refresh people', Option.some('people'))])
	const refused = personDetail(
		AsyncResult.failure(
			Cause.fail(AuthError.make({cause: Option.none(), message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
			{previousSuccess}
		),
		person.id,
		{account: [], signOut: []},
		Option.none()
	)
	assert.isTrue(Option.isNone(refused.detail.person))
	assert.deepStrictEqual(refused.detail.notes, [notice('Access denied')])
})
