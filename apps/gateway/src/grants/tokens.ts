import {Array, DateTime, Duration, Effect, Match, Option, RcMap, Redacted, Schema, Semaphore, pipe} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {HttpClient, HttpClientResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import type {ConnectionIssuer, TokenExchange} from './contract.ts'
import {ConnectionAddress, ConnectionGrant, Token} from './contract.ts'

import type {ConnectionGeneration, ServerId} from '#connections/contract.ts'
import {connectionFailure} from '#connections/failure.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'

type TokenRejection = typeof TokenRejection.Type
const TokenRejection = Schema.Struct({error: Schema.Literal('invalid_grant')})

export function invalidRefresh(status: number, rejected: unknown) {
	return Array.contains([400, 401], status) && Schema.is(TokenRejection)(rejected)
}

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
	// A grant whose refresh token the provider refused shows Expired until it is connected again; a token another call already renewed is left alone.
	const endGrant = SqlSchema.findAll({
		Request: Schema.Struct({
			generation: ConnectionAddress.fields.generation,
			refreshToken: Schema.RedactedFromValue(Schema.NonEmptyString),
			serverId: ConnectionGrant.fields.serverId
		}),
		Result: Schema.Struct({serverId: ConnectionGrant.fields.serverId}),
		execute: request => sql`
				UPDATE ${sql(ConnectionGrant.table)} SET expiresAt = 0, refreshToken = NULL
				WHERE serverId = ${request.serverId} AND refreshToken = ${request.refreshToken}
				AND EXISTS (
					SELECT 1 FROM connections WHERE id = ${request.serverId} AND generation = ${request.generation}
				)
				RETURNING serverId
			`
	})
	const asStorageAuthError = Effect.mapError(connectionFailure('MCP storage failed'))

	const expireGrant = Effect.fnUntraced(
		function* (connection: ConnectionAddress, refreshToken: Redacted.Redacted<string>) {
			if (
				Array.isReadonlyArrayNonEmpty(
					yield* endGrant({generation: connection.generation, refreshToken, serverId: connection.id})
				)
			) {
				yield* sql.afterCommit(reactivity.invalidate(['connections']))
			}
		},
		sql.withTransaction,
		asStorageAuthError
	)

	// Each server's token is read and refreshed one call at a time, so concurrent calls never spend its refresh token twice.
	const locks = yield* RcMap.make({lookup: (_id: ServerId) => Semaphore.make(1)})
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
			const refreshToken = Option.getOrUndefined(spent)
			if (
				refreshToken !== undefined &&
				Array.contains([400, 401], response.status) &&
				invalidRefresh(response.status, Option.getOrUndefined(yield* Effect.option(response.json)))
			) {
				yield* expireGrant(connection, refreshToken)
			}
			return yield* okJson(Token)(response)
		})
		const token = yield* Effect.provideContext(
			fetchDecoded(
				HttpClientRequest.bodyUrlParams(HttpClientRequest.post(issued.tokenEndpoint), {
					// The refresh token leaves its Redacted only for the provider's form.
					...(params.grant_type === 'refresh_token'
						? {...params, refresh_token: Redacted.value(params.refresh_token)}
						: params),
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
			expiresAt: DateTime.addDuration(
				yield* DateTime.now,
				Option.getOrElse(token.expires_in, () => Duration.hours(1))
			),
			// A refresh answer may leave the refresh token out, which keeps the one it spent.
			refreshToken: Option.orElse(token.refresh_token, () => spent),
			serverId: connection.id,
			tokenEndpoint: issued.tokenEndpoint
		}
	})
	return {
		exchange,
		locks,
		token: Effect.fn('Grants.token')(
			function* (id: ServerId, generation: ConnectionGeneration, rejectedToken: Option.Option<string>) {
				// The grant is read under its server's lock, so a call that waited sees the token the one before it saved.
				return yield* Semaphore.withPermit(
					yield* RcMap.get(locks, id),
					Effect.timeout(
						Effect.gen(function* () {
							const connection = yield* connections.target(id)
							if (connection.generation !== generation) {
								return yield* AuthError.make({
									cause: Option.none(),
									message: 'This MCP connection was replaced.',
									reason: AuthReason.cases.Failed.make({})
								})
							}
							const now = yield* DateTime.now
							const grant = Option.getOrUndefined(yield* asStorageAuthError(findGrant(id)))
							if (grant === undefined) {
								return yield* AuthError.make({
									cause: Option.none(),
									message: `Connect ${connection.name} on ${origin}`,
									reason: AuthReason.cases.Failed.make({})
								})
							}
							// A token that can be refreshed is renewed 30 seconds early; one that cannot is used to its end.
							const margin = Option.match(grant.refreshToken, {
								onNone: () => Duration.zero,
								onSome: () => Duration.seconds(30)
							})
							const access = Redacted.value(grant.accessToken)
							if (
								!Option.contains(rejectedToken, access) &&
								DateTime.isGreaterThan(grant.expiresAt, DateTime.addDuration(now, margin))
							) {
								return access
							}
							const refresh = Option.getOrUndefined(grant.refreshToken)
							if (refresh === undefined) {
								return yield* AuthError.make({
									cause: Option.none(),
									message: `Reconnect ${connection.name}; its authorization expired`,
									reason: AuthReason.cases.Failed.make({})
								})
							}
							const renewed = yield* exchange(connection, grant, {grant_type: 'refresh_token', refresh_token: refresh})
							yield* connections.authorize(generation, renewed, {awaitingDiscovery: false})
							return Redacted.value(renewed.accessToken)
						}),
						Duration.seconds(20)
					)
				)
			},
			Effect.scoped,
			Effect.mapError(connectionFailure('Cannot refresh this MCP; reconnect it from the MCP page'))
		)
	}
})
