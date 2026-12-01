import {assert, it} from '@effect/vitest'

import {Cause, Function, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError} from '@deslop/runtime/shared/auth'

import {listWaits, readGroup} from './screen.ts'

const outage = Cause.fail(AuthError.make({error: 'temporarily_unavailable', message: 'Unavailable'}))
const refusal = Cause.fail(AuthError.make({error: 'access_denied', message: 'Admin access required'}))
const inventory = AsyncResult.success(['server'])
const usage = AsyncResult.success(3)

function group(
	items: AsyncResult.AsyncResult<readonly string[], AuthError>,
	count: AsyncResult.AsyncResult<number, AuthError>
) {
	return readGroup(items, count, 'MCP servers', Function.identity)
}

it('waits only while neither pane can show a row or a notice', () => {
	const waiting = group(inventory, AsyncResult.initial())
	assert.isTrue(listWaits(waiting, group(AsyncResult.success([]), usage)))
	assert.isFalse(listWaits(waiting, group(inventory, usage)))
	assert.isFalse(listWaits(waiting, group(AsyncResult.failure(outage), usage)))
})

it('offers Retry for usage failures even when the inventory is empty', () => {
	assert.deepEqual(group(AsyncResult.success([]), AsyncResult.failure(outage)), {
		loading: false,
		problem: 'Couldn’t load MCP servers',
		retry: true,
		rows: undefined
	})
})

it('keeps the pane’s rows through an outage, but never through a refusal', () => {
	assert.deepEqual(group(inventory, AsyncResult.failureWithPrevious(outage, {previous: Option.some(usage)})), {
		loading: false,
		problem: 'Couldn’t refresh MCP servers',
		retry: true,
		rows: ['server']
	})
	assert.deepEqual(group(inventory, AsyncResult.failure(refusal)), {
		loading: false,
		problem: 'Access denied',
		retry: false,
		rows: undefined
	})
})
