import {assert, it} from '@effect/vitest'

import {Context, Effect, Layer} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Auth} from '@deslop/runtime/server/auth'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {GUEST_COOKIE} from './contract.ts'
import {Guests} from './server.ts'

// Gateway names whoever sends a session, and nobody else.
const auth = Layer.succeedContext(
	Auth.makeContext(headers => {
		if (headers['x-owner'] === 'unanswered') return Effect.andThen(TestClock.adjust('2 seconds'), Effect.never)
		return headers['x-owner'] === 'yes'
			? Effect.succeed(Account.make({id: UserId.make('github:7'), name: 'owner', signOut: true}))
			: Effect.fail(AuthError.make({message: 'Sign in', reason: 'SignIn'}))
	})
)

it.effect(
	'one alias for every tab with the same cookie, never the cookie itself, and only Gateway, answering in time, names the owner',
	Effect.fnUntraced(function* () {
		const guests = Context.get(
			yield* Layer.build(
				Layer.provide(Guests.layer, [auth, Layer.provideMerge(Mac.layerWebCrypto, SecureRandom.layerWebCrypto)])
			),
			Guests
		)
		const tab = Headers.fromInput({cookie: `${GUEST_COOKIE}=secret`})
		const first = yield* guests.who(tab)
		assert.deepStrictEqual(yield* guests.who(tab), first)
		assert.match(first.id, /^[\da-f]{12}$/u)
		assert.isFalse(first.isOwner)
		assert.notStrictEqual((yield* guests.who(Headers.empty)).id, (yield* guests.who(Headers.empty)).id)
		assert.isTrue((yield* guests.who(Headers.fromInput({'x-owner': 'yes'}))).isOwner)
		assert.isFalse((yield* guests.who(Headers.fromInput({'x-owner': 'unanswered'}))).isOwner)
	})
)
