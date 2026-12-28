import {networkInterfaces} from 'node:os'

import {assert, it} from '@effect/vitest'

import {Array, Effect, Option, Predicate, Record, Result, String, Struct, pipe} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {Origins, originsOn} from '@deslop/runtime/server/origins'

import {fitPictures, fitText, hasVideo, isPublicIp, publicUrl, webUrl} from './content.ts'
import type {PublicUrl} from './content.ts'
import {Picture} from './contract.ts'
import {Query, captureUrl} from './shared.ts'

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
})

it('cuts a long text to the budget and leaves a short one whole', () => {
	assert.deepStrictEqual(fitText('short talk', 10), {text: 'short talk', tokens: 10 / 3})
	assert.deepStrictEqual(fitText(String.repeat('a', 50), 10), {
		text: `${String.repeat('a', 30)}\n[cut here]`,
		tokens: 10
	})
	assert.deepStrictEqual(fitText(String.repeat('字', 50), 10), {
		text: `${String.repeat('字', 10)}\n[cut here]`,
		tokens: 10
	})
	// The costly half stands first.
	assert.isAtMost(fitText(`${String.repeat('字', 50)}${String.repeat('a', 150)}`, 20).tokens, 20)
})

it('keeps pictures in order until they fill the request', () => {
	assert.deepStrictEqual(
		pipe(
			[
				{position: 0, size: 1_000_000},
				{position: 1, size: 5_500_000},
				{position: 2, size: 4_000_000}
			],
			Array.map(made => Picture.make({bytes: new Uint8Array(made.size), position: made.position, type: 'image/webp'})),
			fitPictures,
			Array.map(Struct.get('position'))
		),
		[0, 2]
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
			[
				'https://example.com/clip',
				'https://intranet.example/clip',
				'http://10.0.0.7/clip',
				'file:///etc/passwd',
				// Our own apps, wherever their names lead.
				'https://stash.example.test/api/notes',
				'https://EXAMPLE.test./',
				'https://notexample.test/clip'
			],
			link =>
				publicUrl(new URL(link)).pipe(
					Effect.provideService(Dns.Dns, dns),
					Effect.provideService(Origins, originsOn('example.test', 'stash')),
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
				'Only public web links can be read.',
				'The link points to a private network.',
				'The link points to a private network.',
				'93.184.216.34'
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
		assert.strictEqual((yield* webUrl('http://example.com:443/post')).port, '443')
		for (const link of [
			'https://[invalid',
			'https://u:pass@youtu.be/id',
			'ftp://www.tiktok.com/video/1',
			'https://example.com:25/post'
		]) {
			const failure = yield* Effect.flip(webUrl(link, {base}))
			assert.deepStrictEqual([failure.reason, failure.cause], [Option.some('Invalid'), Option.none()])
		}
	})
)

function publicAddress(address: string) {
	return isPublicIp(NetAddress.ipFromStringUnsafe(address))
}

it('refuses each address this machine itself holds, a public one too', () => {
	const own = pipe(Record.values(networkInterfaces()), Array.filter(Predicate.isNotUndefined), Array.flatten)
	assert.isNotEmpty(own)
	for (const entry of own) assert.isFalse(publicAddress(entry.address), entry.address)
})

it('permits public destinations and refuses local or reserved addresses, an IPv4-mapped one read as its IPv4', () => {
	assert.isTrue(Array.every(['8.8.8.8', '2606:4700::1111', '::ffff:8.8.8.8'], publicAddress))
	assert.isFalse(
		Array.some(
			[
				'127.0.0.1',
				'192.168.1.2',
				'::1',
				'::',
				'0.0.0.0',
				'::ffff:10.0.0.1',
				'::ffff:127.0.0.1',
				'192.0.2.1',
				// Cloud metadata, then the tailnet's own addresses.
				'169.254.169.254',
				'100.100.100.100',
				'fd7a:115c:a1e0::1'
			],
			publicAddress
		)
	)
})
