import {assert, it} from '@effect/vitest'

import {Cause, DateTime, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {PaneRead} from '@deslop/components/panes'

import {paneNotice, paneRead} from './pane.ts'
import {savedRead} from './snapshot.ts'

import {AuthError} from '#shared/auth.ts'

class StoreError extends Schema.TaggedError<StoreError, {readonly brand: unique symbol}>()('StoreError', {
	message: Schema.String
}) {}

const dropped = AuthError.make({message: 'Gateway is down', reason: 'Unavailable'})

function readOf(error: AuthError | StoreError) {
	return paneRead([AsyncResult.fail(error)], {app: 'Scope', noun: 'apps'})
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
		'Scope'
	)
	assert.isTrue(Option.exists(long, text => text.length === 80 && String.endsWith(text, '…')))
})

it('waits until every read has answered, and says a failure before that', () => {
	const part = {app: 'Scope', noun: 'apps'}
	assert.isTrue(PaneRead.is('Loading')(paneRead([AsyncResult.success(1), AsyncResult.initial()], part)))
	assert.isTrue(PaneRead.is('Failed')(paneRead([AsyncResult.fail(dropped), AsyncResult.initial()], part)))
	assert.isTrue(PaneRead.is('Ready')(paneRead([AsyncResult.success(1)], part)))
})

it('shows that it asks once an outage is asked about anew, but no other failure', () => {
	const part = {app: 'Scope', noun: 'apps'}
	const asked = AsyncResult.waiting(AsyncResult.fail(dropped))
	const broken = AsyncResult.fail(StoreError.make({message: 'Disk is full'}))
	assert.isTrue(PaneRead.is('Loading')(paneRead([AsyncResult.fail(dropped), asked], part)))
	assert.isTrue(PaneRead.is('Failed')(paneRead([asked, broken], part)))
	assert.isTrue(PaneRead.is('Failed')(paneRead([AsyncResult.waiting(broken)], part)))
})

it('keeps showing a saved copy, and says when it is from and why only once the live read stopped waiting', () => {
	const at = DateTime.makeUnsafe('2026-12-24T09:00:00Z')
	const waiting = savedRead(1, at, {waiting: true})
	assert.isTrue(PaneRead.is('Ready')(paneRead([waiting], {app: 'Scope', noun: 'apps'})))
	assert.deepStrictEqual(paneNotice([waiting], 'Scope'), Option.none())
	function says(live: AsyncResult.AsyncResult<number, StoreError>) {
		return Option.getOrThrow(paneNotice([savedRead(1, at, {live, waiting: false})], 'Scope'))
	}
	assert.match(says(AsyncResult.initial()), /^Saved 24 Dec, \d\d:00$/u)
	assert.match(
		says(AsyncResult.fail(StoreError.make({message: 'Disk is full'}))),
		/^Saved 24 Dec, \d\d:00\. Disk is full$/u
	)
})
