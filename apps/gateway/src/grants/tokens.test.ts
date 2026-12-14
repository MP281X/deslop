import {assert, it} from '@effect/vitest'

import {DateTime, Effect, Layer, Option, Redacted, Result} from 'effect'
import type {Schema} from 'effect'

import {Model} from 'effect/schema'

import {layerMemoryStore} from '@deslop/runtime/server/store'

import {GrantOwner, IssuedGrant, OAuthClientId} from './contract.ts'
import {grantRows} from './tokens.ts'

import {ConnectionGeneration, ServerId} from '#connections/contract.ts'
import type {Connection} from '#connections/contract.ts'
import {Connections} from '#connections/server.ts'
import {connectionStorage} from '#connections/storage.ts'

const ISSUER = 'https://provider.example.test'
const TOKEN_ENDPOINT = `${ISSUER}/token`
const ID = ServerId.make('provider')
const GENERATION = ConnectionGeneration.make('gen')
const OWNER = GrantOwner.make({generation: GENERATION, id: ID, issuer: ISSUER, scope: 'mcp'})
// The grant a renewal claimed: its access token, and the client and endpoint that renew it.
const HELD = {
	accessToken: Redacted.make('a1'),
	clientId: OAuthClientId.make('client'),
	generation: GENERATION,
	serverId: ID,
	tokenEndpoint: TOKEN_ENDPOINT
}

function issued(accessToken: string, refreshToken: Option.Option<string>, clientId = `client-${accessToken}`) {
	return IssuedGrant.make({
		accessToken: Redacted.make(accessToken),
		clientId: OAuthClientId.make(clientId),
		expiresAt: Option.none(),
		refreshToken: Option.map(refreshToken, Redacted.make),
		tokenEndpoint: TOKEN_ENDPOINT
	})
}

// A scratch database with a server signed in to, its grant holding one refresh token; `grant` reads it back as plain values.
const setup = Effect.fnUntraced(function* () {
	const context = yield* Layer.build(Layer.provideMerge(Connections.migrations, layerMemoryStore))
	return yield* Effect.provideContext(
		Effect.gen(function* () {
			const storage = yield* connectionStorage
			const rows = yield* grantRows
			const server = {
				error: Option.none(),
				generation: GENERATION,
				icons: [],
				id: ID,
				instructions: Option.none(),
				issuer: Option.some(ISSUER),
				mode: 'oauth' as const,
				name: 'Provider',
				scope: Option.some('mcp'),
				tools: 0,
				url: 'https://mcp.example.test/'
			}
			yield* storage.connections.insertVoid({...server, addedAt: Model.Override(DateTime.makeUnsafe(0))})
			yield* storage.connect(OWNER, issued('a1', Option.some('r1'), HELD.clientId))
			return {
				grant: rows.find(ID).pipe(
					Effect.flatMap(Effect.fromOption),
					Effect.map(found => ({
						accessToken: Redacted.value(found.accessToken),
						expiresAt: Option.map(found.expiresAt, DateTime.toEpochMillis),
						refreshToken: Option.map(found.refreshToken, Redacted.value),
						renewalPending: found.renewalPending
					}))
				),
				rows,
				setMode: (mode: Connection['mode']) => storage.connections.updateVoid({...server, mode}),
				storage
			}
		}),
		context
	)
})

// The renewal's claim: its refresh token spent before the provider is asked.
const claimed = Effect.fnUntraced(function* (rows: Effect.Success<typeof grantRows>) {
	assert.isTrue(
		Option.isSome(yield* rows.claim({generation: GENERATION, refreshToken: Redacted.make('r1'), serverId: ID}))
	)
})

function settled(rows: Effect.Success<typeof grantRows>) {
	return rows.settle({
		claim: HELD,
		expiresAt: Option.some(DateTime.makeUnsafe(3_600_000)),
		issuedToken: Redacted.make('a2'),
		refreshToken: Option.some(Redacted.make('r2'))
	})
}

it.effect(
	'a renewal saves its answer over the grant it claimed',
	Effect.fnUntraced(function* () {
		const test = yield* setup()
		yield* claimed(test.rows)
		assert.deepStrictEqual(yield* test.grant, {
			accessToken: 'a1',
			expiresAt: Option.none(),
			refreshToken: Option.none(),
			renewalPending: true
		})
		assert.isTrue(Option.isSome(yield* settled(test.rows)))
		assert.deepStrictEqual(yield* test.grant, {
			accessToken: 'a2',
			expiresAt: Option.some(3_600_000),
			refreshToken: Option.some('r2'),
			renewalPending: false
		})
	}, Effect.scoped)
)

it.effect(
	'a renewal answered after a reconnection, saved or refused, leaves the new grant',
	Effect.fnUntraced(function* () {
		const test = yield* setup()
		yield* claimed(test.rows)
		yield* test.storage.connect(OWNER, issued('a3', Option.some('r3')))
		const reconnected = {
			accessToken: 'a3',
			expiresAt: Option.none(),
			refreshToken: Option.some('r3'),
			renewalPending: false
		}
		assert.isTrue(Option.isNone(yield* settled(test.rows)))
		assert.deepStrictEqual(yield* test.grant, reconnected)
		assert.isTrue(Option.isNone(yield* test.rows.refuseClaim(HELD)))
		assert.deepStrictEqual(yield* test.grant, reconnected)
	}, Effect.scoped)
)

it.effect(
	'a renewal answered after its bearer was refused leaves the grant expired',
	Effect.fnUntraced(function* () {
		const test = yield* setup()
		yield* claimed(test.rows)
		yield* test.rows.reject({accessToken: Redacted.make('a1'), generation: GENERATION, serverId: ID})
		assert.isTrue(Option.isNone(yield* settled(test.rows)))
		assert.deepStrictEqual(yield* test.grant, {
			accessToken: 'a1',
			expiresAt: Option.some(0),
			refreshToken: Option.none(),
			renewalPending: false
		})
	}, Effect.scoped)
)

it.effect(
	'a refused renewal expires the grant it claimed, and only for its own generation',
	Effect.fnUntraced(function* () {
		const test = yield* setup()
		yield* claimed(test.rows)
		assert.isTrue(Option.isNone(yield* test.rows.refuseClaim({...HELD, generation: ConnectionGeneration.make('old')})))
		assert.isTrue((yield* test.grant).renewalPending)
		assert.isTrue(Option.isSome(yield* test.rows.refuseClaim(HELD)))
		assert.deepStrictEqual(yield* test.grant, {
			accessToken: 'a1',
			expiresAt: Option.some(0),
			refreshToken: Option.none(),
			renewalPending: false
		})
	}, Effect.scoped)
)

it.effect(
	'a sign-in saves its grant only while the server keeps its generation, OAuth mode, issuer and scope',
	Effect.fnUntraced(function* () {
		const test = yield* setup()
		function connect(changed: Partial<Schema.Struct.Type<typeof GrantOwner.fields>>) {
			return Effect.result(
				test.storage.connect(
					GrantOwner.make({
						generation: OWNER.generation,
						id: OWNER.id,
						issuer: OWNER.issuer,
						scope: OWNER.scope,
						...changed
					}),
					issued('a4', Option.none())
				)
			)
		}
		assert.isTrue(Result.isFailure(yield* connect({issuer: 'https://other.example.test'})))
		assert.isTrue(Result.isFailure(yield* connect({scope: 'other'})))
		assert.isTrue(Result.isFailure(yield* connect({generation: ConnectionGeneration.make('old')})))
		yield* test.setMode('public')
		assert.isTrue(Result.isFailure(yield* connect({})))
		assert.strictEqual((yield* test.grant).accessToken, 'a1')
		yield* test.setMode('oauth')
		assert.isTrue(Result.isSuccess(yield* connect({})))
		assert.deepStrictEqual(yield* test.grant, {
			accessToken: 'a4',
			expiresAt: Option.none(),
			refreshToken: Option.none(),
			renewalPending: false
		})
	}, Effect.scoped)
)
