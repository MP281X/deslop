import {assert, it} from '@effect/vitest'

import {Context, Effect, Layer} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Headers} from 'effect/http'

import {GUEST_COOKIE} from './contract.ts'
import {Guests} from './server.ts'

it.effect(
	'one alias for every tab with the same cookie, and never the cookie itself',
	Effect.fnUntraced(function* () {
		const guests = Context.get(
			yield* Layer.build(
				Layer.provide(Guests.layer, Layer.provideMerge(Mac.layerWebCrypto, SecureRandom.layerWebCrypto))
			),
			Guests
		)
		const tab = Headers.fromInput({cookie: `${GUEST_COOKIE}=secret`})
		const first = yield* guests.who(tab)
		assert.deepStrictEqual(yield* guests.who(tab), first)
		assert.match(first, /^[\da-f]{12}$/u)
		assert.notStrictEqual(yield* guests.who(Headers.empty), yield* guests.who(Headers.empty))
	})
)
