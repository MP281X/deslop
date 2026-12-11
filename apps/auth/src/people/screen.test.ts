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

it('a waiting person says how long ago they asked, and a member how they sign in', () => {
	const now = DateTime.makeUnsafe(3 * 3_600_000)
	const rows = othersOf(
		AsyncResult.success([
			Person.make({
				admin: false,
				fullName: Option.some('Giulia Rossi'),
				id: UserId.make('github:2'),
				name: 'giuliarossi',
				requestedAt: Option.some(DateTime.makeUnsafe(3_600_000)),
				role: 'Waiting',
				since: Option.none()
			}),
			Person.make({
				admin: true,
				fullName: Option.none(),
				id: UserId.make('tailnet:3'),
				name: 'pixel',
				requestedAt: Option.none(),
				role: 'Admin',
				since: Option.none()
			})
		]),
		UserId.make('github:1'),
		now
	)
	assert.deepStrictEqual(
		Array.map(rows, row => ({asked: row.asked, facts: row.facts, line: row.item.line})),
		[
			{
				asked: Option.some('@giuliarossi · asked 2h ago'),
				facts: {role: 'Waiting', signIn: 'GitHub', username: '@giuliarossi'},
				line: '@giuliarossi · GitHub'
			},
			{asked: Option.none(), facts: {role: 'Admin', signIn: 'Tailnet', username: '@pixel'}, line: 'Tailnet · Admin'}
		]
	)
})
