import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber, Option, Ref, Result} from 'effect'

import {ConnectionOAuthState, OAuthClient, OAuthCode, ServerMetadata} from './contract.ts'
import {Grants} from './server.ts'

import {ServerId} from '#connections/contract.ts'

const ISSUER = 'https://provider.example.test'

const id = ServerId.make('provider')
const first = ConnectionOAuthState.make('first')
const second = ConnectionOAuthState.make('second')

it.effect(
	'a Connect published during an older exchange prevents that callback from saving credentials',
	Effect.fnUntraced(function* () {
		const signIns = yield* Grants.makeSignIns
		const tokensReady = yield* Deferred.make<void>()
		const saved = yield* Ref.make('')
		yield* signIns.publish(id, first)
		assert.isTrue(yield* signIns.isNewest(id, first))
		const completing = yield* Effect.forkChild(
			Effect.gen(function* () {
				yield* Deferred.await(tokensReady)
				return yield* signIns.commit(id, first, Ref.set(saved, 'older'))
			}),
			{startImmediately: true}
		)
		yield* signIns.publish(id, second)
		yield* Deferred.succeed(tokensReady, undefined)
		assert.isFalse(yield* Fiber.join(completing))
		assert.strictEqual(yield* Ref.get(saved), '')
		assert.isTrue(yield* signIns.commit(id, second, Ref.set(saved, 'newer')))
		assert.strictEqual(yield* Ref.get(saved), 'newer')
	}, Effect.scoped)
)

it.effect(
	'a Connect cannot publish between the final check and the credential write',
	Effect.fnUntraced(function* () {
		const signIns = yield* Grants.makeSignIns
		const writing = yield* Deferred.make<void>()
		const written = yield* Deferred.make<void>()
		yield* signIns.publish(id, first)
		const committing = yield* Effect.forkChild(
			signIns.commit(
				id,
				first,
				Effect.gen(function* () {
					yield* Deferred.succeed(writing, undefined)
					yield* Deferred.await(written)
				})
			)
		)
		yield* Deferred.await(writing)
		const publishing = yield* Effect.forkChild(signIns.publish(id, second), {startImmediately: true})
		assert.isTrue(yield* signIns.isNewest(id, first))
		yield* Deferred.succeed(written, undefined)
		assert.isTrue(yield* Fiber.join(committing))
		yield* Fiber.join(publishing)
		assert.isTrue(yield* signIns.isNewest(id, second))
	}, Effect.scoped)
)

it.effect(
	'a validated callback returns to its starting platform only after saving the grant',
	Effect.fnUntraced(function* () {
		const signIns = yield* Grants.makeSignIns
		const saves = yield* Ref.make(0)
		const metadata = ServerMetadata.make({
			authorization_endpoint: `${ISSUER}/authorize`,
			authorization_response_iss_parameter_supported: Option.some(true),
			client_id_metadata_document_supported: Option.some(true),
			code_challenge_methods_supported: Option.some(['S256']),
			issuer: ISSUER,
			registration_endpoint: Option.none(),
			response_types_supported: Option.some(['code']),
			token_endpoint: `${ISSUER}/token`
		})
		function finish(native: boolean, state: ConnectionOAuthState, issuer: string) {
			return Grants.finishCallback(
				{code: Option.some(OAuthCode.make('approved')), error: Option.none(), iss: Option.some(issuer), state},
				Option.none(),
				{client: OAuthClient.cases.Document.make({}), id, metadata, native},
				() =>
					signIns.commit(
						id,
						state,
						Ref.update(saves, count => count + 1)
					)
			)
		}
		yield* signIns.publish(id, first)
		assert.isTrue(Result.isFailure(yield* Effect.result(finish(true, first, 'https://other.example.test'))))
		assert.strictEqual(yield* Ref.get(saves), 0)
		yield* signIns.publish(id, second)
		assert.isTrue(Option.isNone(yield* finish(true, first, ISSUER)))
		assert.strictEqual(yield* Ref.get(saves), 0)
		assert.deepStrictEqual(yield* finish(true, second, ISSUER), Option.some('gateway://'))
		assert.strictEqual(yield* Ref.get(saves), 1)
		const third = ConnectionOAuthState.make('third')
		yield* signIns.publish(id, third)
		assert.deepStrictEqual(yield* finish(false, third, ISSUER), Option.some('/'))
		assert.strictEqual(yield* Ref.get(saves), 2)
	}, Effect.scoped)
)
