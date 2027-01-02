import {assert, it} from '@effect/vitest'

import {Cause, DateTime, Option, Result, Schema, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {PaneRead} from '@deslop/components/panes'

import {paneNotice, paneRead} from './pane.ts'
import {savedRead} from './snapshot.ts'
import {Mismatch} from './version.ts'

import {AuthError} from '#shared/auth.ts'

class StoreError extends Schema.TaggedError<StoreError, {readonly brand: unique symbol}>()('StoreError', {
	message: Schema.String
}) {}

const PART = {app: 'Scope', noun: 'apps', session: {mismatch: Option.none()}}

const dropped = AuthError.make({message: 'Gateway is down', reason: 'Unavailable'})

function readOf(error: AuthError | StoreError) {
	return paneRead([AsyncResult.fail(error)], PART)
}

function failed(cause: string) {
	return PaneRead.Failed({cause, noun: 'apps'})
}

it('says why a read failed: the app cannot be reached, else its own first line, else the service to check', () => {
	assert.deepStrictEqual(readOf(dropped), failed('Scope can’t be reached.'))
	assert.deepStrictEqual(readOf(StoreError.make({message: '  Disk is full\n    at write'})), failed('Disk is full'))
	assert.deepStrictEqual(readOf(StoreError.make({message: ''})), failed('Check the Scope service.'))
	const long = paneNotice(
		[
			AsyncResult.failureWithPrevious(Cause.fail(StoreError.make({message: String.repeat('word ', 40)})), {
				previous: Option.some(AsyncResult.success(1))
			})
		],
		PART
	)
	assert.isTrue(Option.exists(long, told => told.text.length === 80 && String.endsWith(told.text, '…')))
})

it('waits until every read has answered, and says a failure before that', () => {
	assert.isTrue(PaneRead.is('Loading')(paneRead([AsyncResult.success(1), AsyncResult.initial()], PART)))
	assert.isTrue(PaneRead.is('Failed')(paneRead([AsyncResult.fail(dropped), AsyncResult.initial()], PART)))
	assert.isTrue(PaneRead.is('Ready')(paneRead([AsyncResult.success(1)], PART)))
})

it('shows that it asks once an outage is asked about anew, but no other failure', () => {
	const asked = AsyncResult.waiting(AsyncResult.fail(dropped))
	const broken = AsyncResult.fail(StoreError.make({message: 'Disk is full'}))
	assert.isTrue(PaneRead.is('Loading')(paneRead([AsyncResult.fail(dropped), asked], PART)))
	assert.isTrue(PaneRead.is('Failed')(paneRead([asked, broken], PART)))
	assert.isTrue(PaneRead.is('Failed')(paneRead([AsyncResult.waiting(broken)], PART)))
})

it('keeps showing a saved copy, and says when it is from and why only once the live read stopped waiting', () => {
	const at = DateTime.makeUnsafe('2026-12-24T09:00:00Z')
	const waiting = savedRead(1, at, {waiting: true})
	assert.isTrue(PaneRead.is('Ready')(paneRead([waiting], PART)))
	assert.deepStrictEqual(paneNotice([waiting], PART), Option.none())
	function says(live: AsyncResult.AsyncResult<number, StoreError>) {
		return Option.getOrThrow(paneNotice([savedRead(1, at, {live, waiting: false})], PART))
	}
	assert.match(says(AsyncResult.initial()).text, /^Saved 24 Dec, \d\d:00$/u)
	assert.match(
		says(AsyncResult.fail(StoreError.make({message: 'Disk is full'}))).text,
		/^Saved 24 Dec, \d\d:00\. Disk is full$/u
	)
})

it('names a version mismatch only where an answer could not be read, and never over an outage', () => {
	const unread = AsyncResult.fail(
		AuthError.make({
			cause: Result.getFailure(Schema.decodeUnknownResult(Schema.Struct({note: Schema.String}))({})),
			message: 'The live read stopped.',
			reason: 'Invalid'
		})
	)
	function differs(standing: Mismatch['standing']) {
		return {...PART, session: {mismatch: Option.some(Mismatch.make({progress: Option.none(), standing}))}}
	}
	// The same version: a fault, with Retry.
	assert.isTrue(PaneRead.is('Failed')(paneRead([unread], PART)))
	assert.isTrue(PaneRead.is('Outdated')(paneRead([unread], differs('Ready'))))
	assert.isTrue(PaneRead.is('Failed')(paneRead([AsyncResult.fail(dropped)], differs('Ready'))))
	const at = DateTime.makeUnsafe('2026-12-24T09:00:00Z')
	function said(live: AsyncResult.AsyncResult<number, AuthError>, standing: Mismatch['standing']) {
		const notice = Option.getOrThrow(paneNotice([savedRead(1, at, {live, waiting: false})], differs(standing)))
		return [notice.text, Option.getOrUndefined(Option.map(notice.act, Struct.get('label')))]
	}
	assert.deepStrictEqual(said(unread, 'Ready'), ['Version mismatch with the server', 'Update'])
	assert.deepStrictEqual(said(unread, 'Coming'), [
		'Version mismatch with the server. The update is on its way.',
		undefined
	])
	assert.strictEqual(said(AsyncResult.fail(dropped), 'Ready')[1], 'Retry')
})
