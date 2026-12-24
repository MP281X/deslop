import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Duration, Option, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {GatewayRoute} from '#reads'

import {Writes, browsersOf, failureOf, homeOf} from './screen.ts'
import type {Model} from './screen.ts'

import {AiUsageWindow} from '#ai-metering/contract.ts'
import {AiKeyEntry, AiKeyId} from '#ai-proxy/contract.ts'
import {canRevoke, listed, refusedTitle} from '#revokes/screen.ts'
import {ListedSession} from '#sessions/contract.ts'
import {SPEND_RANGE, UsageRange} from '#usage/contract.ts'

const HOUR = 3_600_000
const now = DateTime.makeUnsafe(40 * 24 * HOUR)

function hoursAgo(hours: number) {
	return DateTime.makeUnsafe(DateTime.toEpochMillis(now) - hours * HOUR)
}

function session(id: string, browser: string, fields: Partial<ListedSession> = {}) {
	return ListedSession.make({
		address: Option.some('10.0.0.1'),
		browser,
		createdAt: hoursAgo(3),
		current: false,
		id: SessionId.make(id),
		lastActivityAt: Option.none(),
		...fields
	})
}

const phone = session('phone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7) Safari/604.1', {current: true})
const mac = session('mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0')
const old = session('old', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/604.1', {
	createdAt: hoursAgo(50),
	host: Option.some('studio')
})
const keyId = AiKeyId.make('first')
const key = AiKeyEntry.make({id: keyId, last4: 'abcd', lastStatus: Option.none(), provider: 'anthropic'})
const unavailable = AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})

function modelOf(fields: Partial<Model> = {}) {
	return {
		account: AsyncResult.success(Account.make({id: UserId.make('github:1'), name: 'owner', signOut: true})),
		asking: Option.none(),
		highlight: '',
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.success([key]),
		refused: [],
		replacing: Option.none(),
		route: GatewayRoute.Home({search: {}}),
		sessions: AsyncResult.success([phone, mac, old]),
		usage: AsyncResult.success(
			AiUsageWindow.make({
				apps: [],
				range: UsageRange.make({from: hoursAgo(24), size: Duration.hours(1), to: now}),
				routes: []
			})
		),
		usageRange: SPEND_RANGE,
		writes: Writes.make({count: 0, feedback: 'success'}),
		...fields
	} satisfies Model
}

function allowed(from: Model) {
	return pipe(
		listed(from),
		Array.filter(row => canRevoke(from, row)),
		Array.map(Struct.get('id'))
	)
}

it('lists each browser by where it runs and when it was last active, the one in use without Sign out', () => {
	assert.deepStrictEqual(
		Array.map(browsersOf(modelOf(), now), row => [row.title, row.value, row.symbol, Option.isSome(row.signOut)]),
		[
			['This iPhone', 'Now', 'iphone', false],
			['Chrome on Mac', '3h', 'globe', true],
			['Safari on studio', '7 Feb', 'safari', true]
		]
	)
})

it('revokes only from the server’s own list, never from a saved copy nor the browser in use', () => {
	const model = modelOf()
	assert.deepStrictEqual(allowed(model), [keyId, 'mac', 'old'])
	assert.deepStrictEqual(allowed({...model, sessions: savedRead([phone, mac], now, {waiting: true})}), [keyId])
	assert.deepStrictEqual(allowed({...model, keys: savedRead([key], now, {waiting: true})}), ['mac', 'old'])
})

it('says what may still be there when nobody confirmed it went', () => {
	const rows = Array.take(listed(modelOf()), 3)
	assert.deepStrictEqual(Array.map(rows, refusedTitle), [
		'The Anthropic key may still work',
		'This iPhone may still be signed in',
		'Chrome on Mac may still be signed in'
	])
})

it('draws once every read has answered, and says which one could not refresh', () => {
	assert.deepStrictEqual(homeOf(modelOf()), {read: READY, stale: Option.none()})
	for (const read of ['keys', 'sessions', 'usage']) {
		assert.deepStrictEqual(homeOf(modelOf({[read]: AsyncResult.initial()})).read, LOADING)
	}
	// The reads wait for the account, so its outage is what the page tells of.
	const away = modelOf({account: AsyncResult.failure(Cause.fail(unavailable)), keys: AsyncResult.initial()})
	assert.deepStrictEqual(homeOf(away).read, PaneRead.Failed({cause: 'Reconnecting…', noun: 'Gateway'}))
	const failed = modelOf({usage: AsyncResult.failure(Cause.fail(unavailable))})
	assert.deepStrictEqual(homeOf(failed), {read: READY, stale: Option.some('Reconnecting…')})
	const stale = AsyncResult.failure(Cause.fail(unavailable), {previousSuccess: Option.some(AsyncResult.success([mac]))})
	assert.deepStrictEqual(homeOf(modelOf({sessions: stale})).stale, Option.some('Couldn’t refresh browsers'))
})

it('tells of every failed revoke at once, each by its own name', () => {
	const [first, second] = [
		{text: 'No answer.', title: 'The Anthropic key may still work'},
		{text: 'No answer.', title: 'Chrome on Mac may still be signed in'}
	] as const
	assert.deepStrictEqual(failureOf([first]), Option.some({...first, count: 1}))
	const both = Option.getOrThrow(failureOf([first, second]))
	assert.isTrue(Array.every([first, second], found => String.includes(both.text, found.title)))
	assert.strictEqual(both.count, 2)
	assert.isTrue(Option.isNone(failureOf([])))
})
