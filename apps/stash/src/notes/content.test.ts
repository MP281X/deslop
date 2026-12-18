import {assert, it} from '@effect/vitest'

import {Array, Effect, Option, Result, String, Struct, pipe} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {fitPictures, fitText, hasVideo, longestSide, publicUrl, webUrl} from './content.ts'
import type {PublicUrl} from './content.ts'
import {Picture} from './contract.ts'
import {Query, captureUrl, fromSource} from './shared.ts'

it('maps every share of the same post to one canonical link', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				'https://twitter.com/jack/status/20?s=20&t=abc',
				'look at this: https://mobile.x.com/jack/status/20.',
				'https://www.tiktok.com/@cook/video/123?_r=1&_t=8kx&is_from_webapp=1',
				'(https://example.com/read?id=7&utm_source=newsletter&fbclid=1#top)',
				'https://en.wikipedia.org/wiki/Rust_(programming_language).',
				'https://youtube.com/watch?v=USeyDcWyVCc&is=h9EZv_PNBm9nlsvD',
				'https://youtu.be/USeyDcWyVCc?is=DMulhHhr4EoyJbVC',
				'https://m.youtube.com/watch?v=USeyDcWyVCc&t=42s',
				'https://www.youtube.com/shorts/LX_f1wuxFFQ?si=abc',
				'no link at all'
			],
			text => captureUrl(text) ?? 'no link'
		),
		[
			'https://x.com/jack/status/20',
			'https://x.com/jack/status/20',
			'https://www.tiktok.com/@cook/video/123',
			'https://example.com/read?id=7',
			'https://en.wikipedia.org/wiki/Rust_(programming_language)',
			'https://www.youtube.com/watch?v=USeyDcWyVCc',
			'https://www.youtube.com/watch?v=USeyDcWyVCc',
			'https://www.youtube.com/watch?v=USeyDcWyVCc',
			'https://www.youtube.com/watch?v=LX_f1wuxFFQ',
			'no link'
		]
	)
})

it('reads a query the way the index spells its words', () => {
	assert.deepStrictEqual(
		Query.parse('#Cooking 図書館 C++ c# ガラス !'),
		Query.make({sources: [], tags: ['cooking'], terms: ['図 書 館', 'cplusplus', 'csharp', 'ガ ラ ス']})
	)
	assert.deepStrictEqual(Query.parse(String.normalize('NFD')('ガラス')), Query.parse('ガラス'))
})

it('reads a from: word as where a note comes from, by its kind or a whole part of its site', () => {
	assert.deepStrictEqual(
		Query.parse('From:TikTok bread'),
		Query.make({sources: ['tiktok'], tags: [], terms: ['bread']})
	)
	assert.isFalse(Query.isBlank(Query.parse('from:x')))
	assert.isTrue(Query.isBlank(Query.parse('from:')))
	assert.deepStrictEqual(
		Array.map(['x', 'twitter', 'youtube', 'tube', 'website'], word =>
			fromSource(word, 'https://twitter.com/lena/status/1')
		),
		[true, true, false, false, false]
	)
	assert.isTrue(fromSource('youtube', 'https://www.youtube.com/watch?v=abc'))
	assert.isTrue(fromSource('youtube.com', 'https://www.youtube.com/watch?v=abc'))
	assert.isFalse(fromSource('tube.com', 'https://www.youtube.com/watch?v=abc'))
	assert.isTrue(fromSource('website', 'https://example.com/read'))
	assert.isFalse(fromSource('example', 'not a link'))
})

it('cuts a long text to the budget and leaves a short one whole', () => {
	const fitted = fitText(String.repeat('a', 500_000))
	assert.strictEqual(fitText('short talk'), 'short talk')
	assert.isAtMost(String.length(fitted), 400_020)
	assert.isTrue(String.endsWith(fitted, '[cut here]'))
	assert.isAtMost(String.length(fitText(String.repeat('字', 200_000))), 100_020)
})

// A PNG of the given size whose header names its sides.
function picture(label: string, bytes: number, side = 1000) {
	const png = new Uint8Array(bytes)
	png.set([0x89, 0x50])
	new DataView(png.buffer).setUint32(16, side)
	new DataView(png.buffer).setUint32(20, side)
	return Picture.make({bytes: png, label, type: 'image/png'})
}

it('keeps pictures in order until they fill the request, skipping any over 2000 px', () => {
	assert.deepStrictEqual(
		Array.map(
			fitPictures([
				picture('preview', 1_000_000),
				picture('wide', 1000, 2400),
				picture('huge', 5_500_000),
				picture('slide', 4_000_000),
				picture('still', 2_000_000)
			]),
			Struct.get('label')
		),
		['preview', 'slide']
	)
})

it('reads the longer side of a GIF from its header, and none of a file that is no picture', () => {
	assert.deepStrictEqual(
		[
			longestSide(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02])),
			longestSide(new Uint8Array(16))
		],
		[Option.some(800), Option.none()]
	)
})

// `true` only while the compiler refuses a link publicUrl did not check; one it accepts, or one an upgrade turns `any`, stops this file compiling.
type Unchecked = [{address: NetAddress.IpAddress; url: URL}] extends [PublicUrl] ? false : true

it.effect(
	'reads only a named host whose every address is public',
	Effect.fnUntraced(function* () {
		// intranet.example also resolves into a private network.
		const dns = Dns.make({
			lookup: Effect.fnUntraced(function* (host) {
				return yield* pipe(
					host === 'intranet.example' ? ['93.184.216.34', '10.0.0.7'] : ['93.184.216.34'],
					Array.map(address => Result.getOrThrow(NetAddress.ipFromString(address))),
					Effect.succeed
				)
			})
		})
		const answers = yield* Effect.forEach(
			['https://example.com/clip', 'https://intranet.example/clip', 'http://10.0.0.7/clip', 'file:///etc/passwd'],
			link =>
				publicUrl(new URL(link)).pipe(
					Effect.provideService(Dns.Dns, dns),
					Effect.result,
					Effect.map(answer =>
						Result.match(answer, {
							onFailure: error => error.message,
							onSuccess: target => NetAddress.formatIp(target.address)
						})
					)
				),
			{concurrency: 1}
		)
		assert.deepStrictEqual<[Unchecked, ...string[]]>(
			[true, ...answers],
			[
				true,
				'93.184.216.34',
				'The link points to a private network.',
				'Only public web links can be read.',
				'Only public web links can be read.'
			]
		)
	})
)

it('reports no video for malformed links instead of throwing', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				'https://www.youtube.com/watch?v=abc',
				'https://www.tiktok.com/@cook/video/123',
				'https://www.tiktok.com/@cook/photo/123',
				'https://x.com/jack/status/20',
				'https://example.com/article',
				'https://[invalid',
				'https://example.com:99999/video',
				'not a link'
			],
			hasVideo
		),
		[true, true, false, true, false, false, false, false]
	)
})

it.effect(
	'resolves relative redirects and rejects invalid or credentialed provider links without retaining their input',
	Effect.fnUntraced(function* () {
		const base = new URL('https://example.com/start?signature=private')
		assert.strictEqual((yield* webUrl('/post', {base})).href, 'https://example.com/post')
		for (const link of ['https://[invalid', 'https://u:pass@youtu.be/id', 'ftp://www.tiktok.com/video/1']) {
			const failure = yield* Effect.flip(webUrl(link, {base}))
			assert.deepStrictEqual([failure.reason, failure.cause], [Option.some('Invalid'), Option.none()])
		}
	})
)
