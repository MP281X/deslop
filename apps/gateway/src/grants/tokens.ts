import {Array, DateTime, Duration, Effect, Fiber, FiberMap, Match, Option, Redacted, Schema, pipe} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {HttpClient, HttpClientResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import type {ConnectionIssuer, TokenExchange} from './contract.ts'
import {ConnectionAddress, ConnectionGrant, Token} from './contract.ts'

import {FailureReason} from '#connections/contract.ts'
import type {ConnectionGeneration, ServerId} from '#connections/contract.ts'
import {asStorageAuthError, connectionFailure} from '#connections/failure.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'
import {removedServer} from '#connections/storage.ts'

type TokenRejection = typeof TokenRejection.Type
const TokenRejection = Schema.Struct({error: Schema.Literal('invalid_grant')})

export function invalidRefresh(status: number, rejected: unknown) {
	return Array.contains([400, 401], status) && Schema.is(TokenRejection)(rejected)
}

// Rotations past their claim, owned by the service rather than the call that started one: a caller giving up cannot strand a spent refresh token, and a caller arriving meanwhile awaits the same answer. The claim and the handoff run without interruption between them.
export const makeRenewals = Effect.fn('Tokens.makeRenewals')(function* <K, A, E>() {
	const fibers = yield* FiberMap.make<K, A, E>()
	return {
		running: (key: K) =>
			Effect.map(
				FiberMap.get(fibers, key),
				Option.map(fiber => Fiber.join(fiber))
			),
		start: <C, CE, CR, R>(key: K, claimed: Effect.Effect<C, CE, CR>, renew: (claim: C) => Effect.Effect<A, E, R>) =>
			Effect.uninterruptible(
				Effect.flatMap(claimed, claim =>
					Effect.map(FiberMap.run(fibers, key, renew(claim)), fiber => Fiber.join(fiber))
				)
			)
	}
})

export const makeTokens = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const reactivity = yield* Reactivity.Reactivity
	const connections = yield* Connections
	const origin = yield* gatewayUrl
	const findGrant = SqlSchema.findOneOption({
		Request: ConnectionGrant.fields.serverId,
		Result: ConnectionGrant,
		execute: id => sql`SELECT * FROM ${sql(ConnectionGrant.table)} WHERE serverId = ${id}`
	})
	const lock = yield* keyedLock<ServerId>()
	// Only the bearer actually refused can invalidate its grant. No remote call runs inside a transaction.
	const reject = SqlSchema.findOneOption({
		Request: Schema.Struct({
			accessToken: Token.fields.access_token,
			generation: ConnectionAddress.fields.generation,
			serverId: ConnectionGrant.fields.serverId
		}),
		Result: Schema.Struct({serverId: ConnectionGrant.fields.serverId}),
		execute: request => sql`
			UPDATE ${sql(ConnectionGrant.table)} SET expiresAt = 0, refreshToken = NULL, renewalPending = 0
			WHERE serverId = ${request.serverId} AND accessToken = ${request.accessToken}
			AND EXISTS (SELECT 1 FROM connections WHERE id = ${request.serverId} AND generation = ${request.generation})
			RETURNING serverId
		`
	})
	const expire = Effect.fnUntraced(function* (
		id: ServerId,
		generation: ConnectionGeneration,
		accessToken: Redacted.Redacted
	) {
		if (Option.isSome(yield* asStorageAuthError(reject({accessToken, generation, serverId: id})))) {
			yield* reactivity.invalidate(['connections'])
		}
	})
	const claim = SqlSchema.findOneOption({
		Request: Schema.Struct({
			generation: ConnectionAddress.fields.generation,
			refreshToken: Token.fields.access_token,
			serverId: ConnectionGrant.fields.serverId
		}),
		Result: Schema.Struct({serverId: ConnectionGrant.fields.serverId}),
		execute: request => sql`
			UPDATE ${sql(ConnectionGrant.table)} SET refreshToken = NULL, renewalPending = 1
			WHERE serverId = ${request.serverId} AND refreshToken = ${request.refreshToken}
			AND EXISTS (SELECT 1 FROM connections WHERE id = ${request.serverId} AND generation = ${request.generation})
			RETURNING serverId
		`
	})
	const http = yield* Effect.context<HttpClient.HttpClient>()
	const exchange = Effect.fnUntraced(function* (
		connection: ConnectionAddress,
		issued: ConnectionIssuer,
		params: TokenExchange
	) {
		// The refresh token this exchange spends, if it renews a grant.
		const spent = pipe(
			Match.value(params),
			Match.when({grant_type: 'refresh_token'}, request => Option.some(request.refresh_token)),
			Match.orElse(() => Option.none())
		)
		// A refused refresh is read inside the same deadline, so its grant expires only on the provider's own word.
		const read = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
			if (
				Option.isSome(spent) &&
				Array.contains([400, 401], response.status) &&
				invalidRefresh(response.status, Option.getOrUndefined(yield* Effect.option(response.json)))
			) {
				return yield* AuthError.make({
					cause: Option.some(FailureReason.cases.Unauthorized.make({})),
					message: 'The provider refused renewal. Sign in again.',
					reason: AuthReason.cases.Failed.make({})
				})
			}
			return yield* okJson(Token)(response)
		})
		const issuedAt = yield* DateTime.now
		const token = yield* Effect.provideContext(
			fetchDecoded(
				HttpClientRequest.bodyUrlParams(HttpClientRequest.post(issued.tokenEndpoint), {
					// Each credential leaves its Redacted only for the provider's form.
					...(params.grant_type === 'refresh_token'
						? {...params, refresh_token: Redacted.value(params.refresh_token)}
						: {...params, code_verifier: Redacted.value(params.code_verifier)}),
					client_id: issued.clientId,
					resource: connection.url
				}),
				read,
				Duration.seconds(20)
			),
			http
		)
		return {
			accessToken: token.access_token,
			clientId: issued.clientId,
			expiresAt: Option.map(token.expires_in, lifetime => DateTime.addDuration(issuedAt, lifetime)),
			// A refresh answer may leave the refresh token out, which keeps the one it spent.
			refreshToken: Option.orElse(token.refresh_token, () => spent),
			renewalPending: false,
			serverId: connection.id,
			tokenEndpoint: issued.tokenEndpoint
		}
	})
	// The rotation a claimed refresh token starts: the bounded exchange, then the save that names its generation.
	function renew(
		connection: ConnectionAddress,
		grant: ConnectionGrant,
		refreshToken: Redacted.Redacted,
		generation: ConnectionGeneration
	) {
		return exchange(connection, grant, {grant_type: 'refresh_token', refresh_token: refreshToken}).pipe(
			Effect.tap(renewed => connections.authorize(generation, renewed, {awaitingDiscovery: false})),
			Effect.tapError(error => {
				if (Schema.is(AuthError)(error) && Option.exists(error.cause, Schema.is(FailureReason.cases.Unauthorized))) {
					return expire(connection.id, generation, grant.accessToken)
				}
				return Effect.void
			}),
			Effect.onError(() => reactivity.invalidate(['connections'])),
			Effect.map(renewed => Redacted.value(renewed.accessToken))
		)
	}
	const renewals = yield* makeRenewals<ConnectionGeneration, string, Effect.Error<ReturnType<typeof renew>>>()
	// Under the server's lock: the token to use now, or the renewal to await once the lock is free.
	const token = Effect.fnUntraced(function* (
		id: ServerId,
		generation: ConnectionGeneration,
		rejectedToken: Option.Option<string>
	) {
		const connection = yield* connections.target(id)
		if (connection.generation !== generation) return yield* removedServer
		// A renewal this process started is awaited, whatever the grant shows meanwhile; one lost to a restart or a failure is never replayed.
		const running = yield* renewals.running(generation)
		if (Option.isSome(running)) return {wait: running.value}
		const grant = Option.getOrUndefined(yield* asStorageAuthError(findGrant(id)))
		if (grant === undefined || grant.renewalPending) {
			return yield* AuthError.make({
				cause: Option.some(
					grant === undefined
						? FailureReason.cases.Unauthorized.make({})
						: FailureReason.cases.RenewalUnconfirmed.make({})
				),
				message: `Sign in to ${connection.name} on ${origin}`,
				reason: AuthReason.cases.Failed.make({})
			})
		}
		const access = Redacted.value(grant.accessToken)
		const now = yield* DateTime.now
		const refused = Option.contains(rejectedToken, access)
		if (!refused && !Option.exists(grant.expiresAt, at => DateTime.isLessThanOrEqualTo(at, now))) {
			return {wait: Effect.succeed(access)}
		}
		const refreshToken = Option.getOrUndefined(grant.refreshToken)
		if (refreshToken === undefined) {
			if (refused) yield* expire(id, generation, grant.accessToken)
			return yield* AuthError.make({
				cause: Option.some(FailureReason.cases.Unauthorized.make({})),
				message: `Sign in to ${connection.name} again`,
				reason: AuthReason.cases.Failed.make({})
			})
		}
		// Commit before dispatch. A lost answer, failed save or restart must never replay a rotation.
		return {
			wait: yield* renewals.start(
				generation,
				Effect.flatMap(asStorageAuthError(claim({generation, refreshToken, serverId: id})), claimed =>
					Option.isSome(claimed) ? Effect.void : removedServer
				),
				() => renew(connection, grant, refreshToken, generation)
			)
		}
	})
	return {
		exchange,
		lock,
		refused: Effect.fn('Grants.refused')(function* (
			id: ServerId,
			generation: ConnectionGeneration,
			rejectedToken: string
		) {
			yield* lock(id, expire(id, generation, Redacted.make(rejectedToken)))
		}),
		// Waiting for the lock and reading the grant have their own bound; the caller's deadline then only ends its wait for a renewal, which finishes regardless.
		token: Effect.fn('Grants.token')(
			(id: ServerId, generation: ConnectionGeneration, rejectedToken: Option.Option<string>) =>
				lock(id, token(id, generation, rejectedToken)).pipe(
					Effect.timeout(Duration.seconds(5)),
					Effect.flatMap(result => result.wait)
				),
			Effect.timeout(Duration.seconds(25)),
			Effect.mapError(connectionFailure('Cannot renew authorization'))
		)
	}
})
