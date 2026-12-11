import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason, UserId} from '@deslop/runtime/shared/auth'

import {PeopleReadError, Person} from './contract.ts'
import {answersTo, othersOf, problem} from './screen.ts'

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
	const stale = AsyncResult.failure(
		Cause.fail(PeopleReadError.make({cause: Option.none(), message: 'Cannot read people'})),
		{previousSuccess}
	)
	assert.deepStrictEqual(
		Array.map(othersOf(stale, UserId.make('github:1'), DateTime.makeUnsafe(0)), found => found.item.id),
		[person.id]
	)
	assert.lengthOf(answersTo(stale, person.id, Option.none()), 2)
	assert.deepStrictEqual(problem(stale, 'people'), [{retry: true, text: 'Couldn’t refresh people'}])
	const refused = AsyncResult.failure(
		Cause.fail(AuthError.make({cause: Option.none(), message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
		{previousSuccess}
	)
	assert.deepStrictEqual(othersOf(refused, UserId.make('github:1'), DateTime.makeUnsafe(0)), [])
	assert.deepStrictEqual(answersTo(refused, person.id, Option.none()), [])
	assert.deepStrictEqual(problem(refused, 'people'), [{retry: false, text: 'Access denied'}])
})
