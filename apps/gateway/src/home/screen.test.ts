import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Duration, Option, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {NO_DELETIONS, deleteAnswered, deleteRow, offeredUndo, undoDelete} from '@deslop/components/undo'
import type {DeleteFailure} from '@deslop/components/undo'
import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {GatewayRoute} from '#reads'

import {Writes, browsersOf, failureOf, homeOf} from './screen.ts'
import type {Model} from './screen.ts'

import {AiUsageWindow} from '#ai-metering/contract.ts'
import {AiKeyEntry, AiKeyId} from '#ai-proxy/contract.ts'
import {canRevoke, listed, refusedTitle, replaced, revokedText, settled, shown, withoutFailed} from '#revokes/screen.ts'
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
		deletions: NO_DELETIONS,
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

function revoked(model: Model, id: string) {
	return {
		...model,
		deletions: Option.getOrThrow(deleteRow(model.deletions, {id, open: Option.none(), rows: shown(model).rows}))
			.deletions
	}
}

function answered(model: Model, failure: Option.Option<DeleteFailure>) {
	return {...model, deletions: deleteAnswered(model.deletions, {attempt: model.deletions.attempts, failure}).deletions}
}

function ids(model: Model) {
	return Array.map(shown(model).rows, Struct.get('id'))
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

it('takes a key or a browser away at the tap, and brings it back in its place at Undo', () => {
	const model = modelOf()
	assert.deepStrictEqual(ids(model), [keyId, 'phone', 'mac', 'old'])
	const gone = answered(revoked(model, 'mac'), Option.none())
	assert.deepStrictEqual(ids(gone), [keyId, 'phone', 'old'])
	// The server's list has let go of it before Undo is pressed.
	const read = settled(gone, {...gone, sessions: AsyncResult.success([phone, old])})
	const back = Option.getOrThrow(undoDelete(read.deletions, read.deletions.attempts))
	assert.deepStrictEqual(ids({...read, deletions: back.deletions}), [keyId, 'phone', 'mac', 'old'])
	// Until the server has it back, it cannot be revoked again.
	assert.deepStrictEqual(allowed({...read, deletions: back.deletions}), [keyId, 'old'])
	assert.deepStrictEqual(shown(revoked(model, keyId)).keys, [])
	assert.deepStrictEqual(ids(answered(revoked(model, 'old'), Option.some('refused'))), ids(model))
})

it('revokes only from the server’s own list, never from a saved copy nor the browser in use', () => {
	const model = modelOf()
	assert.deepStrictEqual(allowed(model), [keyId, 'mac', 'old'])
	assert.deepStrictEqual(allowed({...model, sessions: savedRead([phone, mac], now, {waiting: true})}), [keyId])
	assert.deepStrictEqual(allowed({...model, keys: savedRead([key], now, {waiting: true})}), ['mac', 'old'])
})

it('ends a key’s Undo once another is saved in its place, and no other Undo', () => {
	const withoutKey = answered(revoked(modelOf(), keyId), Option.none())
	assert.isTrue(Option.isNone(offeredUndo(replaced(withoutKey, 'anthropic'))))
	assert.isTrue(Option.isSome(offeredUndo(replaced(withoutKey, 'openai'))))
	const withoutMac = answered(revoked(modelOf(), 'mac'), Option.none())
	assert.isTrue(Option.isSome(offeredUndo(replaced(withoutMac, 'anthropic'))))
	// A browser signed out before the key stays on offer alone.
	const both = replaced(revoked(withoutMac, keyId), 'anthropic')
	assert.deepStrictEqual(
		Option.map(offeredUndo(both), offer => Array.map(offer.items, item => item.row.id)),
		Option.some(['mac'])
	)
	const newer = AiKeyEntry.make(Struct.assign(key, {id: AiKeyId.make('second')}))
	assert.deepStrictEqual(shown({...withoutKey, keys: AsyncResult.success([newer])}).keys, [newer])
})

it('says what went, and what may still be there when nobody confirmed it', () => {
	const rows = Array.take(listed(modelOf()), 3)
	assert.deepStrictEqual(
		Array.map(rows, row => revokedText([row])),
		['Revoked Anthropic key', 'Signed out This iPhone', 'Signed out Chrome on Mac']
	)
	assert.deepStrictEqual(
		pipe([...rows], Option.liftPredicate(Array.isArrayNonEmpty), Option.map(revokedText)),
		Option.some('Revoked 1 key, signed out 2 browsers')
	)
	assert.deepStrictEqual(Array.map(rows, refusedTitle), [
		'The Anthropic key may still work',
		'This iPhone may still be signed in',
		'Chrome on Mac may still be signed in'
	])
})

it('draws once every read has answered, and says why one could not refresh', () => {
	assert.deepStrictEqual(homeOf(modelOf()), {read: READY, stale: Option.none()})
	for (const read of ['keys', 'sessions', 'usage']) {
		assert.deepStrictEqual(homeOf(modelOf({[read]: AsyncResult.initial()})).read, LOADING)
	}
	// The reads wait for the account, so its outage is what the page tells of.
	const away = modelOf({account: AsyncResult.failure(Cause.fail(unavailable)), keys: AsyncResult.initial()})
	assert.deepStrictEqual(homeOf(away).read, PaneRead.Failed({cause: 'Gateway can’t be reached.', noun: 'Gateway'}))
	const failed = modelOf({usage: AsyncResult.failure(Cause.fail(unavailable))})
	assert.deepStrictEqual(homeOf(failed), {read: READY, stale: Option.some('Gateway can’t be reached.')})
	const stale = AsyncResult.failure(Cause.fail(unavailable), {previousSuccess: Option.some(AsyncResult.success([mac]))})
	assert.deepStrictEqual(homeOf(modelOf({sessions: stale})).stale, Option.some('Gateway can’t be reached.'))
})

it('puts a failed revoke’s row back and stops offering it, whatever was revoked since', () => {
	const model = modelOf()
	const one = revoked(model, 'mac')
	const both = revoked(one, 'old')
	const first = withoutFailed(both.deletions, one.deletions.attempts)
	assert.deepStrictEqual(ids({...model, deletions: first}), [keyId, 'phone', 'mac'])
	assert.isTrue(Option.isSome(offeredUndo(first)))
	assert.isTrue(Option.isNone(offeredUndo(withoutFailed(first, both.deletions.attempts))))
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
