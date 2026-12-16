import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option} from 'effect'

import {dayOf} from '@deslop/components/format'
import {UserId} from '@deslop/runtime/shared/auth'
import {ListedPerson, personSessions} from '@deslop/runtime/shared/identity'
import type {Role} from '@deslop/runtime/shared/identity'

import {peopleRows} from './screen.ts'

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
