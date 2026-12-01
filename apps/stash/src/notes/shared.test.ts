import {assert, it} from '@effect/vitest'

import {Array, Option, Schema} from 'effect'

import {TagName} from './contract.ts'
import {
	Clipboard,
	captureTarget,
	captureUrl,
	composeAttempt,
	openTarget,
	pasteAttempt,
	tagCounts,
	webLinksOnly
} from './shared.ts'

it('orders tags by how many notes use them, then by name', () => {
	assert.deepStrictEqual(
		tagCounts([
			{tags: Array.map(['cooking', 'quick meals'], tag => TagName.make(tag))},
			{tags: Array.map(['cooking', 'history'], tag => TagName.make(tag))}
		]),
		[
			{count: 2, tag: 'cooking'},
			{count: 1, tag: 'history'},
			{count: 1, tag: 'quick meals'}
		]
	)
})

it('keeps web links and turns any other destination into its text', () => {
	assert.strictEqual(
		webLinksOnly('- [Docs](https://example.com/a) and [call](tel:123), [app](shortcuts://run) <sms:1> <https://x.com>'),
		'- [Docs](https://example.com/a) and call, app sms:1 <https://x.com>'
	)
})

it('opens the exact saved target independently of the link used to join notes', () => {
	const first = 'https://youtu.be/USeyDcWyVCc?t=90'
	const later = 'https://m.youtube.com/watch?v=USeyDcWyVCc&t=180#chapter'
	const selected = 'https://example.com/read?q=a%20b&z=%2B#here'
	assert.strictEqual(captureUrl(first), captureUrl(later))
	assert.strictEqual(captureTarget(first), first)
	assert.strictEqual(captureTarget(later), later)
	assert.strictEqual(captureTarget(`Clip this: (${selected})`), selected)
	assert.deepStrictEqual(
		openTarget({openUrl: Option.some(selected), url: Option.some('https://example.com/read')}),
		Option.some(selected)
	)
	assert.deepStrictEqual(openTarget({openUrl: Option.none(), url: Option.some(first)}), Option.some(first))
	assert.deepStrictEqual(openTarget({openUrl: Option.some('file:///etc/passwd'), url: Option.none()}), Option.none())
})

it('keeps an unchanged draft and id on retry but gives edited or re-authorized drafts a new id', () => {
	const first = composeAttempt('A draft\n', 1)
	assert.isTrue(Schema.is(Schema.String.check(Schema.isUUID(4)))(first.id))
	assert.strictEqual(composeAttempt('A draft\n', 1, first), first)
	assert.notStrictEqual(composeAttempt('A draft', 1, first).id, first.id)
	assert.notStrictEqual(composeAttempt('A draft\n', 2, first).id, first.id)
})

it('binds one paste capture to the original photo and assigns another paste its own id', () => {
	const jpeg = Clipboard.cases.Photo.make({jpeg: '/9j/'})
	const first = pasteAttempt(jpeg, 1)
	assert.isTrue(Schema.is(Schema.String.check(Schema.isUUID(4)))(first.id))
	assert.deepStrictEqual(first.input, jpeg)
	assert.notStrictEqual(pasteAttempt(jpeg, 1).id, first.id)
})
