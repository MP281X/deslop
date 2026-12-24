import {assert, it} from '@effect/vitest'

import {Array, HashSet, Option} from 'effect'

import {captureKey, captureTarget, captureUrl, imageKey, linkKey, namesLink, openTarget} from './shared.ts'

it('opens the exact saved target independently of the link used to join notes', () => {
	const first = 'https://youtu.be/USeyDcWyVCc?t=90'
	const later = 'https://m.youtube.com/watch?v=USeyDcWyVCc&t=180#chapter'
	const selected = 'https://example.com/read?q=a%20b&z=%2B#here'
	assert.strictEqual(captureUrl(first), captureUrl(later))
	assert.strictEqual(captureTarget(first), first)
	assert.strictEqual(captureUrl(selected), 'https://example.com/read?q=a%20b&z=%2B')
	assert.strictEqual(captureTarget(later), later)
	assert.strictEqual(captureTarget(`Clip this: (${selected})`), selected)
	assert.deepStrictEqual(
		openTarget({openUrl: Option.some(selected), url: Option.some('https://example.com/read')}),
		Option.some(selected)
	)
	assert.deepStrictEqual(openTarget({openUrl: Option.none(), url: Option.some(first)}), Option.some(first))
	assert.deepStrictEqual(openTarget({openUrl: Option.some('file:///etc/passwd'), url: Option.none()}), Option.none())
})

it('names one post, link, text or photo the same however it was shared, and keeps other pages apart', () => {
	const same = [
		['https://x.com/alias/status/123', 'https://twitter.com/other/status/123?s=20', 'https://x.com/i/web/status/123'],
		[
			'https://emilkowal.ski/ui/building-a-drawer-component?utm_source=share',
			'Read https://emilkowal.ski/ui/building-a-drawer-component#snap.'
		],
		['https://www.youtube.com/watch?v=abcd1234567', 'https://youtu.be/abcd1234567'],
		[
			'https://open.spotify.com/track/1?si=a',
			'https://open.spotify.com/track/1?si=b',
			'https://open.spotify.com/track/1'
		],
		['Revisit this idea', '  Revisit this idea\r\n']
	]
	for (const group of same) {
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(group, captureKey))), 1, group[0])
	}
	const apart = [
		'https://x.com/search?q=type',
		'https://x.com/search?q=color',
		'https://example.org/#/a',
		'https://example.org/#/b',
		'https://example.org/#!/c',
		'https://x.com/alias/status/124',
		'https://example.org/a',
		'https://example.org/a!',
		'https://example.org/a?si=2',
		'https://youtube.com/results?v=abcd1234567',
		'https://youtube.com/watch?v=abcd1234567',
		'https://example.org/page?rev=1',
		'https://example.org/page?rev=2',
		'Revisit this idea!',
		'revisit this idea'
	]
	assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(apart, captureKey))), apart.length)
	assert.strictEqual(captureKey('https://x.com/alias/status/123'), linkKey('https://x.com/alias/status/123'))
	assert.notStrictEqual(imageKey('00'), captureKey('00'))
})

it('names a link only where the words show it whole, its own closing parenthesis included', () => {
	assert.isTrue(namesLink('See https://example.org/doc.', 'https://example.org/doc'))
	assert.isTrue(namesLink('(https://example.org/wiki/Test_(a))', 'https://example.org/wiki/Test_(a)'))
	assert.isFalse(namesLink('https://example.org/wiki/Test_(a)', 'https://example.org/wiki/Test_(a'))
	assert.isFalse(namesLink('https://example.org/docs/more', 'https://example.org/doc'))
	assert.isTrue(namesLink('Read “https://a.dev/path”', 'https://a.dev/path'))
})
