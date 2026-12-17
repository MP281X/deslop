import {assert, it} from '@effect/vitest'

import {Option, Predicate, Schema} from 'effect'

import {AuthError, AuthReason} from './auth.ts'

it('keeps a cause in process and leaves it off the wire', () => {
	const failure = AuthError.make({
		cause: Option.some('transport detail'),
		message: 'Gateway is unavailable',
		reason: AuthReason.cases.Unavailable.make({})
	})
	const Codec = Schema.toCodecJson(AuthError)
	const encoded = Schema.encodeSync(Codec)(failure)
	assert.isFalse(Predicate.hasProperty(encoded, 'cause'))
	assert.isTrue(Option.contains(failure.cause, 'transport detail'))
	const decoded = Schema.decodeSync(Codec)(encoded)
	assert.strictEqual(decoded.message, failure.message)
	assert.isTrue(Option.isNone(decoded.cause))
})
