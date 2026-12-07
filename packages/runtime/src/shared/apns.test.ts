import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {apnsAnswer, deviceHeaders, tooLargeAnswer} from './apns.ts'
import type {Delivered, ApnsAnswer} from './apns.ts'

function answer(status: number, reason: Option.Option<string>) {
	return apnsAnswer({channel: Option.none(), reason, status})._tag
}

it('separates accepted delivery, retry, dead tokens, gone channels, oversized payloads and permanent refusal', () => {
	assert.deepStrictEqual(
		[
			answer(200, Option.none()),
			answer(429, Option.none()),
			answer(500, Option.none()),
			answer(503, Option.none()),
			answer(410, Option.none()),
			answer(400, Option.some('BadDeviceToken')),
			answer(400, Option.some('Unregistered')),
			answer(400, Option.some('ChannelNotRegistered')),
			answer(403, Option.some('ExpiredProviderToken')),
			answer(413, Option.some('PayloadTooLarge')),
			answer(403, Option.none()),
			answer(400, Option.some('TopicDisallowed'))
		],
		[
			'Accepted',
			'Retry',
			'Retry',
			'Retry',
			'DeadToken',
			'DeadToken',
			'DeadToken',
			'ChannelGone',
			'Retry',
			'TooLarge',
			'Refused',
			'Refused'
		]
	)
})

it('answers a body past Apple’s limit as too large, and leaves one at the limit to Apple', () => {
	assert.deepStrictEqual(
		[
			Option.map(tooLargeAnswer(4096), outcome => outcome._tag),
			Option.map(tooLargeAnswer(4097), outcome => outcome._tag)
		],
		[Option.none(), Option.some('TooLarge')]
	)
})

it('sends a collapse id as Apple’s collapse header, and none when the alert has none', () => {
	assert.deepStrictEqual(
		[
			deviceHeaders('xyz.example.app', 'alert', 10, Option.some('onepunch:200'))['apns-collapse-id'],
			deviceHeaders('xyz.example.app', 'alert', 10, Option.none())['apns-collapse-id']
		],
		['onepunch:200', undefined]
	)
})

// Only an accepted answer is evidence a receipt is recorded on; an answer turned `any` by an upgrade stops this file compiling.
type Proves<A> = [A] extends [Delivered] ? true : false

it('takes only an accepted answer as evidence of delivery', () => {
	const proves: [
		Proves<typeof ApnsAnswer.cases.Refused.Type>,
		Proves<typeof ApnsAnswer.cases.Retry.Type>,
		Proves<ApnsAnswer>,
		Proves<Delivered>
	] = [false, false, false, true]
	assert.deepStrictEqual(proves, [false, false, false, true])
})
