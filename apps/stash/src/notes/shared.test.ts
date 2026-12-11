import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {captureTarget, captureUrl, openTarget} from './shared.ts'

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
