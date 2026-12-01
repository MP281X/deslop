import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError} from '@deslop/runtime/shared/auth'

import {NotesError} from './contract.ts'
import {detailRead} from './screen.ts'

it('keeps the previous detail while a new version waits or reports an outage', () => {
	const read = AsyncResult.success('Saved body')
	const outage = AsyncResult.fail(NotesError.make({message: 'Storage did not answer'}))
	assert.strictEqual(detailRead(read, AsyncResult.initial(true)), read)
	assert.deepStrictEqual(AsyncResult.value(detailRead(read, outage)), Option.some('Saved body'))
	assert.isTrue(AsyncResult.isFailure(detailRead(AsyncResult.initial(), outage)))
})

it('drops refused detail and keeps it hidden until a version actually answers', () => {
	const refusal: AsyncResult.AsyncResult<string, AuthError | NotesError> = AsyncResult.fail(
		AuthError.make({error: 'access_denied', message: 'Not allowed'})
	)
	const denied = detailRead(AsyncResult.success('Protected body'), refusal)
	assert.isTrue(Option.isNone(AsyncResult.value(denied)))
	assert.strictEqual(detailRead(denied, AsyncResult.initial(true)), refusal)
	assert.strictEqual(detailRead(denied, AsyncResult.fail(NotesError.make({message: 'Unavailable'}))), refusal)
	assert.deepStrictEqual(
		AsyncResult.value(detailRead(denied, AsyncResult.success('New body'))),
		Option.some('New body')
	)
})
