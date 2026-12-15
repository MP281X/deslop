import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {dayOf} from '@deslop/components/format'
import {AuthError, AuthReason, UserId} from '@deslop/runtime/shared/auth'

import {ListedPerson, PeopleReadError} from './contract.ts'
import type {Role} from './contract.ts'
import {actsFor, actsOn, peopleGroups, peopleOf, peopleRows, personSessions, problem} from './screen.ts'

const HOUR = 3_600_000

const NOW = DateTime.makeUnsafe(40 * 24 * HOUR)

function hoursAgo(hours: number) {
	return DateTime.makeUnsafe(DateTime.toEpochMillis(NOW) - hours * HOUR)
}

function personOf(id: string, name: string, role: Role, fields: Partial<ListedPerson> = {}) {
	return ListedPerson.make({
		admin: role === 'Admin',
		fullName: Option.none(),
		id: UserId.make(id),
		name,
		requestedAt: Option.none(),
		role,
		sessions: [],
		since: Option.none(),
		...fields
	})
}

it('a failed directory refresh keeps the permitted person but an actual refusal clears it', () => {
	const person = personOf('github:2', 'waiting', 'Waiting')
	const previousSuccess = Option.some(AsyncResult.success([person]))
	const stale = AsyncResult.failure(Cause.fail(PeopleReadError.make({message: 'Cannot read people'})), {
		previousSuccess
	})
	assert.deepStrictEqual(Array.map(peopleOf(stale, DateTime.makeUnsafe(0)), Struct.get('id')), [person.id])
	assert.lengthOf(actsOn(stale, person.id, Option.none()), 2)
	assert.deepStrictEqual(problem(stale, 'people'), [{retry: true, text: 'Couldn’t refresh people'}])
	const refused = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
		{previousSuccess}
	)
	assert.deepStrictEqual(peopleOf(refused, DateTime.makeUnsafe(0)), [])
	assert.deepStrictEqual(actsOn(refused, person.id, Option.none()), [])
	assert.deepStrictEqual(problem(refused, 'people'), [{retry: false, text: 'Access denied'}])
})

it('an admin answers a waiting person, removes a member and does nothing to another admin', () => {
	assert.deepStrictEqual(actsFor('Waiting'), ['approve', 'deny'])
	assert.deepStrictEqual(actsFor('Member'), ['remove'])
	assert.deepStrictEqual(actsFor('Admin'), [])
})

it('every person leads with their handle, so two of one name read apart, and says their state', () => {
	const rows = peopleRows(
		[
			personOf('github:2', 'theopark', 'Waiting', {
				fullName: Option.some('Theo Park'),
				requestedAt: Option.some(hoursAgo(2))
			}),
			personOf('github:4', 'theop', 'Waiting', {
				fullName: Option.some('Theo Park'),
				requestedAt: Option.some(hoursAgo(1))
			}),
			personOf('tailnet:3', 'pixel', 'Admin'),
			personOf('github:5', 'nora', 'Member', {sessions: [Option.some(hoursAgo(3)), Option.none()]})
		],
		NOW
	)
	assert.deepStrictEqual(
		Array.map(rows, row => ({line: row.line, name: row.name, since: row.since, state: row.state})),
		[
			{
				line: '@theopark · GitHub',
				name: 'Theo Park',
				since: dayOf(hoursAgo(2), NOW),
				state: {text: 'Waiting', tone: 'warning'}
			},
			{
				line: '@theop · GitHub',
				name: 'Theo Park',
				since: dayOf(hoursAgo(1), NOW),
				state: {text: 'Waiting', tone: 'warning'}
			},
			{line: '@pixel · Admin · Tailnet', name: 'pixel', since: '—', state: {text: 'Idle', tone: 'inactive'}},
			{line: '@nora · Member · GitHub', name: 'nora', since: '—', state: {text: 'Active 3\u00a0h ago', tone: 'healthy'}}
		]
	)
	assert.deepStrictEqual(
		Array.map(rows[3]?.facts ?? [], fact => [fact.label, fact.value]),
		[
			['Handle', '@nora'],
			['Role', 'Member'],
			['Sign-in', 'GitHub'],
			['Active sessions', '1 of 2'],
			['Since', '—']
		]
	)
})

it('counts the sessions with a request in the last day as active, and keeps the latest request', () => {
	const sessions = personSessions(
		[Option.some(hoursAgo(30)), Option.none(), Option.some(hoursAgo(3)), Option.some(hoursAgo(20))],
		NOW
	)
	assert.strictEqual(sessions.active, 2)
	assert.strictEqual(sessions.total, 4)
	assert.deepStrictEqual(
		Option.map(sessions.lastActive, DateTime.toEpochMillis),
		Option.some(DateTime.toEpochMillis(NOW) - 3 * HOUR)
	)
	assert.isTrue(Option.isNone(personSessions([Option.none()], NOW).lastActive))
})

it('only waiting people go to the request menu, preserving the order of the other people', () => {
	const groups = peopleGroups(
		peopleRows(
			[
				personOf('github:1', 'owner', 'Admin'),
				personOf('github:2', 'alex', 'Waiting'),
				personOf('github:3', 'sam', 'Member')
			],
			NOW
		)
	)
	assert.deepStrictEqual(Array.map(groups.waiting, Struct.get('handle')), ['@alex'])
	assert.deepStrictEqual(Array.map(groups.members, Struct.get('handle')), ['@owner', '@sam'])
})
