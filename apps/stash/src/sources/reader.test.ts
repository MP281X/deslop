import {assert, it} from '@effect/vitest'

import {Number, Array, Effect, Option, Ref, Result} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {Origins, originsOn} from '@deslop/runtime/server/origins'

import {readPublicArticle} from './reader.ts'

const ARTICLE = 'https://example.com/articles/a-plain-post'

it.effect(
	'only serializes a plain article on a public host, checking the chosen and resolved URLs',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(Array.empty<string>())
		const dns = Dns.make({
			lookup: host =>
				Effect.succeed([
					Result.getOrThrow(NetAddress.ipFromString(host === 'lan.example' ? '192.168.0.4' : '93.184.216.34'))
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
				readPublicArticle(new URL(candidate[0]), new URL(candidate[1]), url =>
					Ref.update(requests, Array.append(url.href))
				).pipe(
					Effect.provideService(Dns.Dns, dns),
					Effect.provideService(Origins, originsOn('example.test', 'stash')),
					Effect.result,
					Effect.map(Result.getFailure),
					Effect.map(Option.flatMap(error => error.reason))
				),
			{concurrency: 1}
		)
		assert.deepStrictEqual(seen, [
			Option.none(),
			...Array.makeBy(Number.decrement(cases.length), () => Option.some('ReaderPrivate' as const))
		])
		assert.deepStrictEqual(yield* Ref.get(requests), [`https://r.jina.ai/${ARTICLE}`])
	})
)
