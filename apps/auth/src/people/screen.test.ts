import {assert, it} from '@effect/vitest'

import {Cause, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, UserId} from '@deslop/runtime/shared/auth'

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
		AsyncResult.failure(Cause.fail(PeopleReadError.make({message: 'Cannot read people'})), {previousSuccess}),
		person.id,
		{account: [], signOut: []}
	)
	assert.equal(stale.detail.person?.item.id, person.id)
	assert.deepStrictEqual(stale.detail.notes, [notice('Couldn’t refresh people', 'people')])
	const refused = personDetail(
		AsyncResult.failure(Cause.fail(AuthError.make({error: 'access_denied', message: 'Refused'})), {previousSuccess}),
		person.id,
		{account: [], signOut: []}
	)
	assert.isUndefined(refused.detail.person)
	assert.deepStrictEqual(refused.detail.notes, [notice('Access denied')])
})
