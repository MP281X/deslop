import {assert, it} from '@effect/vitest'

import {Array, HashSet, Option, String} from 'effect'

import {captureKey, captureTarget, captureUrl, imageKey, linkOf, openTarget, targetKey} from './shared.ts'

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
		[
			'https://www.tiktok.com/@lena/video/7311',
			'https://m.tiktok.com/v/7311.html?_r=1',
			'http://tiktok.com/@renamed/photo/7311/?_t=8a&_r=1'
		],
		['https://vm.tiktok.com/ZNeAbc/', 'https://vm.tiktok.com/ZNeAbc?k=1'],
		[
			'https://www.reddit.com/r/css/comments/1abc/a_title/?share_id=x&utm_name=y',
			'https://m.reddit.com/comments/1abc',
			'reddit https://reddit.com/r/css/comments/1abc/'
		],
		['https://www.instagram.com/reel/Cx_1/?igsh=a', 'https://instagram.com/lena/p/Cx_1/?img_index=2'],
		[
			'https://en.m.wikipedia.org/wiki/Drawer',
			'http://en.wikipedia.org/wiki/Drawer/',
			'https://en.wikipedia.org/wiki/Drawer#Uses'
		],
		[
			'https://www.example.org/a/?b=1&gclid=x&UTM_Source=y',
			'http://m.example.org/a?b=1',
			'https://example.org:443/a/?b=1&fbclid=z'
		],
		['https://example.org', 'http://www.example.org/?utm_source=x'],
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
		'https://example.org/a?ref=main',
		'https://example.org/a?source=b',
		'https://example.org/a?b=1&b=2',
		'https://example.org/a?b=2&b=1',
		'https://example.org:8443/a',
		'https://docs.example.org/a',
		'https://example.org/A',
		'https://www.instagram.com/reels/audio/1/',
		'https://www.instagram.com/reels/audio/2/',
		'https://www.reddit.com/r/css/comments/1abc/a_title/k1/',
		'https://www.reddit.com/r/css/comments/1abc/a_title/k2/',
		'https://www.tiktok.com/@lena',
		'https://vm.tiktok.com/ZNeAbc/',
		'https://vm.tiktok.com/ZNeAbd/',
		'https://youtube.com/results?v=abcd1234567',
		'https://youtube.com/watch?v=abcd1234567',
		'https://example.org/page?rev=1',
		'https://example.org/page?rev=2',
		'https://example.org/page?q=a',
		'https://example.org/page?q=a.',
		'https://example.org/page?sig=Ab',
		'https://example.org/page?sig=Ab.',
		'Revisit this idea!',
		'revisit this idea'
	]
	assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(apart, captureKey))), apart.length)
	assert.notStrictEqual(imageKey('00'), captureKey('00'))
})

it('leaves a signed link as it was signed, and strips any other of what says who shared it', () => {
	const signed = 'https://files.example.org/a%20b/?utm_source=x&X-Amz-Expires=60&X-Amz-Signature=0f%2B&q=a%20b'
	assert.strictEqual(captureUrl(signed), new URL(signed).href)
	assert.notStrictEqual(captureKey(signed), captureKey(String.replace(signed, '/?', '?')))
	assert.strictEqual(captureUrl('https://example.org/a/?utm_source=x&q=a%20b'), 'https://example.org/a/?q=a%20b')
	const post = 'https://reddit.com/comments/1abc/a_title/?sig=xyz&utm_source=a'
	assert.strictEqual(captureUrl(post), post)
	assert.strictEqual(captureKey(post), captureKey('https://reddit.com/comments/1abc'))
})

it('takes a text for one link where a browser would open it, and words or another kind of address for none', () => {
	const links = [
		[' https://Example.org/a. ', 'https://Example.org/a.'],
		['https://example.org/?q=two words', 'https://example.org/?q=two%20words'],
		['https://example.org/"a"', 'https://example.org/%22a%22']
	] as const
	for (const link of links) assert.deepStrictEqual(linkOf(link[0]), Option.some(link[1]))
	for (const text of ['Read https://example.org', 'two words', 'file:///etc/passwd', 'https://a:b@example.org/']) {
		assert.deepStrictEqual(linkOf(text), Option.none(), text)
	}
})

it('names what a short link led to, but not the page a site shows in place of a post that is gone', () => {
	assert.deepStrictEqual(
		targetKey('https://www.tiktok.com/@lena/video/7311?_r=1'),
		Option.some(captureKey('https://www.tiktok.com/@lena/video/7311'))
	)
	assert.deepStrictEqual(targetKey('https://www.tiktok.com/?_r=1'), Option.none())
	assert.deepStrictEqual(
		targetKey('https://example.org/a/?utm_source=x'),
		Option.some(captureKey('https://example.org/a'))
	)
})
