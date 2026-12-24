import {assert, it} from '@effect/vitest'

import {Cause, DateTime, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {PaneRead} from '@deslop/components/panes'

import {paneNotice, paneRead} from './pane.ts'
import {savedRead} from './snapshot.ts'

import {AuthError, AuthReason} from '#shared/auth.ts'

class StoreError extends Schema.TaggedError<StoreError, {readonly brand: unique symbol}>()('StoreError', {
	message: Schema.String
}) {}

const dropped = AuthError.make({message: 'Gateway is down', reason: AuthReason.cases.Unavailable.make({})})

function readOf(error: AuthError | StoreError) {
	return paneRead([AsyncResult.fail(error)], {app: 'Scope', noun: 'apps'})
}

function failed(cause: string) {
	return PaneRead.Failed({cause, noun: 'apps'})
}

it('says why a read failed: Reconnecting… only for a dropped connection, else its own first line, else the service to check', () => {
	assert.deepStrictEqual(readOf(dropped), failed('Reconnecting…'))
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

it('keeps showing a saved copy, and says it is one only once the live read stopped waiting', () => {
	const at = DateTime.makeUnsafe('2026-12-24T09:00:00Z')
	const waiting = savedRead(1, at, {waiting: true})
	assert.isTrue(PaneRead.is('Ready')(paneRead([waiting], {app: 'Scope', noun: 'apps'})))
	assert.deepStrictEqual(paneNotice([waiting], 'Scope'), Option.none())
	assert.isTrue(Option.isSome(paneNotice([savedRead(1, at, {waiting: false})], 'Scope')))
})
