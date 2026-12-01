import {assert, it} from '@effect/vitest'

import {Array, Boolean, Effect, Function, Option, Ref, Result, pipe} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {readPublicArticle} from './reader.ts'

const ARTICLE = 'https://example.com/articles/a-plain-post'

it.effect(
	'only serializes a plain article on a public host, checking the chosen and resolved URLs',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(Array.empty<string>())
		const dns = Dns.make({
			lookup: host =>
				Effect.succeed([
					Result.getOrThrow(
						NetAddress.ipFromString(
							Boolean.match(host === 'lan.example', {
								onFalse: Function.constant('93.184.216.34'),
								onTrue: Function.constant('192.168.0.4')
							})
						)
					)
				])
		})
		const cases = [
			[ARTICLE, ARTICLE],
			[`${ARTICLE}?utm_source=signed`, ARTICLE],
			[`${ARTICLE}#section`, ARTICLE],
			[`${ARTICLE}?`, ARTICLE],
			['https://:secret@example.com/articles/a-plain-post', ARTICLE],
			[ARTICLE, 'https://example.com/private/file'],
			[ARTICLE, 'https://example.com/share/abcdef'],
			[ARTICLE, 'https://docs.google.com/document/d/hidden'],
			[ARTICLE, 'https://lan.example/articles/hidden'],
			[ARTICLE, 'file:///tmp/article']
		] as const
		const seen = yield* Effect.forEach(
			cases,
			candidate =>
				pipe(
					readPublicArticle(new URL(candidate[0]), new URL(candidate[1]), url =>
						Ref.update(requests, Array.append(url.href))
					),
					Effect.provideService(Dns.Dns, dns),
					Effect.result,
					Effect.map(result => Option.map(Result.getFailure(result), error => error.reason))
				),
			{concurrency: 1}
		)
		assert.deepStrictEqual(seen, [
			Option.none(),
			...Array.makeBy(cases.length - 1, () => Option.some('ReaderPrivate' as const))
		])
		assert.deepStrictEqual(yield* Ref.get(requests), [`https://r.jina.ai/${ARTICLE}`])
	})
)
