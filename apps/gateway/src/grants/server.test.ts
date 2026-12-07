import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber, Number, Option, Ref, Result, Schema, pipe} from 'effect'

import {AuthError, DEVELOPER} from '@deslop/runtime/shared/auth'

import {
	ConnectParams,
	ConnectionOAuthState,
	OAuthClient,
	OAuthCode,
	ServerMetadata,
	connectReturnUrl,
	readNativeConnectReturn
} from './contract.ts'
import {Grants, authorizeConnect} from './server.ts'
import {invalidRefresh} from './tokens.ts'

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
		yield* signIns.start(id, Effect.succeed({state: first}))
		assert.isTrue(yield* signIns.isNewest(id, first))
		const completing = yield* Effect.forkChild(
			Effect.gen(function* () {
				yield* Deferred.await(tokensReady)
				return yield* signIns.commit(id, first, Ref.set(saved, 'older'))
			}),
			{startImmediately: true}
		)
		yield* signIns.start(id, Effect.succeed({state: second}))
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
		yield* signIns.start(id, Effect.succeed({state: first}))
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
		const publishing = yield* Effect.forkChild(signIns.start(id, Effect.succeed({state: second})), {
			startImmediately: true
		})
		assert.isTrue(yield* signIns.isNewest(id, first))
		yield* Deferred.succeed(written, undefined)
		assert.isTrue(yield* Fiber.join(committing))
		yield* Fiber.join(publishing)
		assert.isTrue(yield* signIns.isNewest(id, second))
	}, Effect.scoped)
)

it.effect(
	'only a validated current callback can save the grant',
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
		function finish(state: ConnectionOAuthState, issuer: string) {
			return Grants.finishCallback(
				{code: Option.some(OAuthCode.make('approved')), error: Option.none(), iss: Option.some(issuer), state},
				Option.none(),
				{client: OAuthClient.cases.Document.make({}), id, metadata},
				() => signIns.commit(id, state, Ref.update(saves, Number.increment))
			)
		}
		yield* signIns.start(id, Effect.succeed({state: first}))
		assert.isTrue(Result.isFailure(yield* Effect.result(finish(first, 'https://other.example.test'))))
		assert.strictEqual(yield* Ref.get(saves), 0)
		yield* signIns.start(id, Effect.succeed({state: second}))
		assert.isFalse(yield* finish(first, ISSUER))
		assert.strictEqual(yield* Ref.get(saves), 0)
		assert.isTrue(yield* finish(second, ISSUER))
		assert.strictEqual(yield* Ref.get(saves), 1)
		const third = ConnectionOAuthState.make('third')
		yield* signIns.start(id, Effect.succeed({state: third}))
		assert.isTrue(yield* finish(third, ISSUER))
		assert.strictEqual(yield* Ref.get(saves), 2)
	}, Effect.scoped)
)

it('recognizes only typed invalid_grant token rejections', () => {
	assert.isFalse(invalidRefresh(400, 'bad request'))
	assert.isFalse(invalidRefresh(401, {error: 'invalid_client'}))
	assert.isFalse(invalidRefresh(429, {error: 'invalid_grant'}))
	assert.isFalse(invalidRefresh(400, {error: 'INVALID_GRANT'}))
	assert.isTrue(invalidRefresh(400, {error: 'invalid_grant'}))
})

it('encodes only the exact row, range and fixed outcome for each host', () => {
	const returned = {connection: id, outcome: 'connected', period: '7d'} as const
	assert.strictEqual(connectReturnUrl(returned, {native: false}), '/?connection=provider&outcome=connected&period=7d')
	assert.deepStrictEqual(readNativeConnectReturn(connectReturnUrl(returned, {native: true})), Option.some(returned))
	assert.isTrue(Option.isNone(readNativeConnectReturn('gateway://?connection=provider&outcome=connected&period=wrong')))
	assert.isTrue(
		Option.isNone(readNativeConnectReturn('gateway://other?connection=provider&outcome=connected&period=7d'))
	)
})

it.effect(
	'a changed server generation prevents an otherwise-current discovery from publishing',
	Effect.fnUntraced(function* () {
		const signIns = yield* Grants.makeSignIns
		const current = yield* Ref.make(true)
		const saved = yield* Ref.make(0)
		yield* signIns.start(id, Effect.succeed({state: first}))
		yield* Ref.set(current, false)
		assert.isFalse(yield* signIns.commit(id, first, Ref.update(saved, Number.increment), Ref.get(current)))
		assert.strictEqual(yield* Ref.get(saved), 0)
	}, Effect.scoped)
)

it.effect(
	'Connect refuses anonymous and non-admin callers without reading their parameters',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const read = pipe(
			reads,
			Ref.update(Number.increment),
			Effect.andThen(Schema.decodeUnknownEffect(ConnectParams)({}))
		)
		const anonymous = yield* Effect.flip(
			authorizeConnect(AuthError.make({cause: Option.none(), error: Option.none(), message: 'Sign in first'}), read)
		)
		assert.isTrue(Schema.is(AuthError)(anonymous))
		const member = yield* Effect.flip(authorizeConnect(Effect.succeed({...DEVELOPER, admin: false}), read))
		assert.isTrue(Schema.is(AuthError)(member))
		assert.strictEqual(yield* Ref.get(reads), 0)

		assert.isTrue(Schema.isSchemaError(yield* Effect.flip(authorizeConnect(Effect.succeed(DEVELOPER), read))))
		assert.strictEqual(yield* Ref.get(reads), 1)
	})
)
