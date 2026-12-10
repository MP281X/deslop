import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {AuthRoute} from '#reads'

import {bucketOf, figureOf, homeOf, indexOf, momentAt, shareOf, totalOf} from './screen.ts'

import {SignedAccount} from '#identity/contract.ts'
import {ListedSession, SessionId, SlotRequests} from '#sessions/contract.ts'

const HOUR = 3_600_000
const MINUTE = 60_000
const now = DateTime.makeUnsafe(40 * 24 * HOUR + 30 * 60_000)

function session(id: string, browser: string) {
	return ListedSession.make({
		address: Option.some('10.0.0.1'),
		browser,
		current: false,
		expiresAt: now,
		id: SessionId.make(id),
		lastActivityAt: Option.none()
	})
}

function sent(id: string, hoursAgo: number, allowed: number, denied: number) {
	return SlotRequests.make({
		allowed,
		at: DateTime.makeUnsafe(DateTime.toEpochMillis(now) - (DateTime.toEpochMillis(now) % HOUR) - hoursAgo * HOUR),
		denied,
		session: SessionId.make(id)
	})
}

const viewer = SignedAccount.make({
	admin: false,
	fullName: Option.none(),
	id: UserId.make('github:1'),
	name: 'viewer',
	role: 'Member',
	signOut: false
})

function modelOf(
	sessions: readonly ListedSession[],
	requests: AsyncResult.AsyncResult<readonly SlotRequests[]>,
	range: TimeFrame
) {
	return {
		account: AsyncResult.success(Option.some(viewer)),
		admission: Option.none(),
		denying: Option.none(),
		ended: Option.none(),
		ending: Option.none(),
		hasListBehind: false,
		people: AsyncResult.initial(),
		requests,
		route: AuthRoute.Home({search: {range: Option.some(range)}}),
		sessionError: Option.none(),
		sessions: AsyncResult.success(sessions),
		signInError: Option.none()
	}
}

// What the home draws from these sessions and requests, as a signed-in person's screen.
function boardOf(
	sessions: readonly ListedSession[],
	requests: readonly SlotRequests[],
	range: TimeFrame,
	at: DateTime.Utc
) {
	return Option.getOrThrow(
		homeOf(modelOf(sessions, AsyncResult.success(requests), range), at, Option.some(viewer)).board
	)
}

const phone = session('phone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7) Safari/604.1')
const mac = session('mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0')

it('puts each hour in its slot, the current hour last, and leaves hours without requests at zero', () => {
	const board = boardOf([phone], [sent('phone', 0, 4, 0), sent('phone', 2, 1, 1)], '24h', now)
	assert.strictEqual(board.slots, 24)
	assert.deepStrictEqual(momentAt(board, 23), {allowed: 4, denied: 0})
	assert.deepStrictEqual(momentAt(board, 21), {allowed: 1, denied: 1})
	assert.deepStrictEqual(momentAt(board, 22), {allowed: 0, denied: 0})
})

it('groups the hours of a longer range into slots of a few hours, and drops requests older than the range', () => {
	const board = boardOf(
		[phone],
		[sent('phone', 0, 2, 0), sent('phone', 1, 3, 0), sent('phone', 24 * 8, 9, 0)],
		'7d',
		now
	)
	assert.strictEqual(board.slots, 56)
	assert.strictEqual(
		totalOf(
			Array.reduce(board.moments, {allowed: 0, denied: 0}, (sum, moment) => ({
				allowed: sum.allowed + moment.allowed,
				denied: sum.denied + moment.denied
			}))
		),
		5
	)
})

function minuteSent(id: string, minutesAgo: number, allowed: number) {
	return SlotRequests.make({
		allowed,
		at: DateTime.makeUnsafe(DateTime.toEpochMillis(now) - (DateTime.toEpochMillis(now) % MINUTE) - minutesAgo * MINUTE),
		denied: 0,
		session: SessionId.make(id)
	})
}

it('draws one slot per minute over the last hour and ten over the last ten minutes', () => {
	const hour = boardOf(
		[phone],
		[minuteSent('phone', 0, 4), minuteSent('phone', 59, 2), minuteSent('phone', 60, 9)],
		'1h',
		now
	)
	assert.strictEqual(hour.slots, 60)
	assert.deepStrictEqual(momentAt(hour, 59), {allowed: 4, denied: 0})
	assert.deepStrictEqual(momentAt(hour, 0), {allowed: 2, denied: 0})
	const ten = boardOf([phone], [minuteSent('phone', 3, 7), minuteSent('phone', 10, 9)], '10m', now)
	assert.strictEqual(ten.slots, 10)
	assert.deepStrictEqual(momentAt(ten, 6), {allowed: 7, denied: 0})
	assert.strictEqual(ten.peak, 6)
	assert.strictEqual(bucketOf('10m').words, 'minute')
	assert.strictEqual(bucketOf('1h').short, '1m')
	assert.strictEqual(bucketOf('7d').words, '3 hours')
})

it('splits the requests by session and device, ignores sessions that are gone, and names the busiest moment', () => {
	const board = boardOf(
		[phone, mac],
		[sent('phone', 3, 5, 0), sent('mac', 3, 2, 3), sent('mac', 1, 1, 0), sent('gone', 1, 99, 0)],
		'24h',
		now
	)
	assert.deepStrictEqual(
		Array.map(board.rows, row => [row.device, row.counts[20]?.allowed]),
		[
			['iPhone', 5],
			['Mac', 2]
		]
	)
	assert.deepStrictEqual(
		Array.map(board.devices, device => [device.name, device.allowed[20]]),
		[
			['iPhone', 5],
			['Mac', 2]
		]
	)
	assert.strictEqual(board.peak, 20)
	assert.strictEqual(shareOf(momentAt(board, 20)), 3 / 10)
})

it('names the newest moment busiest when nothing was requested, and finds the slot of a number', () => {
	const board = boardOf([phone], [], '24h', now)
	assert.strictEqual(board.peak, 23)
	assert.deepStrictEqual(indexOf(board, board.first + 5), Option.some(5))
	assert.isTrue(Option.isNone(indexOf(board, board.first - 1)))
})

it('keeps the request count unknown until the history has arrived', () => {
	assert.isFalse(homeOf(modelOf([phone], AsyncResult.initial(), '24h'), now, Option.some(viewer)).requested)
	assert.isTrue(homeOf(modelOf([phone], AsyncResult.success([]), '24h'), now, Option.some(viewer)).requested)
})

it('writes a count whole up to the millions and shortened beyond', () => {
	assert.strictEqual(figureOf(9_999_999), '9,999,999')
	assert.strictEqual(figureOf(150_004_578_887), '150B')
})
