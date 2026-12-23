import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Predicate, Record} from 'effect'

import {Headers} from 'effect/http'

import {layerWithoutCallers} from './strangers.ts'

it.effect(
	'records what a stranger asked for without who they are',
	Effect.fnUntraced(function* () {
		const context = yield* Layer.build(layerWithoutCallers)
		const seen = yield* Effect.all(
			{
				printed: Effect.map(Headers.CurrentRedactedNames, names =>
					Headers.redact(
						Headers.fromInput({
							accept: 'text/html',
							cookie: 'guest=1',
							referer: 'https://from.example',
							'user-agent': 'Browser/1',
							'x-forwarded-for': '203.0.113.7'
						}),
						names
					)
				),
				span: Effect.currentSpan
			},
			{concurrency: 1}
		).pipe(
			Effect.withSpan('Strangers.request', {
				attributes: {
					'client.address': '203.0.113.7',
					'http.response.status_code': 200,
					'url.full': 'https://page.example/?fbclid=1',
					'url.query': 'fbclid=1',
					'user_agent.original': 'Browser/1'
				},
				kind: 'server'
			}),
			Effect.provideContext(context)
		)
		assert.deepStrictEqual(Array.fromIterable(seen.span.attributes), [
			['http.response.status_code', 200],
			['url.full', 'https://page.example/']
		])
		// A hidden value is no longer a string.
		assert.deepStrictEqual(Record.filter(seen.printed, Predicate.isString), {accept: 'text/html'})
	})
)
