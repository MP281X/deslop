import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {personSessions} from './mcp-app.ts'

const HOUR = 3_600_000
const now = DateTime.makeUnsafe(40 * 24 * HOUR)

function hoursAgo(hours: number) {
	return Option.some(DateTime.makeUnsafe(DateTime.toEpochMillis(now) - hours * HOUR))
}

it('counts the sessions with a request in the last day as active, and keeps the latest request', () => {
	const sessions = personSessions([hoursAgo(30), Option.none(), hoursAgo(3), hoursAgo(20)], now)
	assert.strictEqual(sessions.active, 2)
	assert.strictEqual(sessions.total, 4)
	assert.deepStrictEqual(
		Option.map(sessions.lastActive, DateTime.toEpochMillis),
		Option.some(DateTime.toEpochMillis(now) - 3 * HOUR)
	)
})

it('has no latest request for someone whose sessions never made one', () => {
	assert.isTrue(Option.isNone(personSessions([Option.none()], now).lastActive))
})
