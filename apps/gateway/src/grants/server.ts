import {
	Array,
	Boolean,
	Cache,
	DateTime,
	Duration,
	Context,
	Function,
	Effect,
	Equal,
	HashMap,
	Layer,
	Match,
	Option,
	RcMap,
	Redacted,
	Ref,
	Result,
	Schema,
	Semaphore,
	Struct,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {requireAdmin} from '@deslop/runtime/server/auth'
import type {Admin, User, UserId} from '@deslop/runtime/shared/auth'
import {AuthError} from '@deslop/runtime/shared/auth'

import type {
	Callback,
	ConnectParams,
	ConnectionIssuer,
	ConnectionOAuthState,
	OAuthCode,
	ServerMetadata,
	TokenExchange
} from './contract.ts'
import {
	ConnectionAddress,
	ConnectionGrant,
	OAuthClient,
	Registration,
	RegistrationBody,
	Token,
	connectable
} from './contract.ts'
import {destination, flowLifetime, makeFlow} from './flow.ts'
import type {Destination} from './flow.ts'
import {currentMetadata, startFlow, validateAuthorizationResponseIssuer} from './provider.ts'

import type {ConnectionGeneration, ConnectionState, ServerId, ServerIdentity} from '#connections/contract.ts'
import {failureMessage} from '#connections/contract.ts'
import {connectionFailure, describe} from '#connections/failure.ts'
import {clientMetadata} from '#connections/metadata.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'

export type CallbackFlow = {client: OAuthClient; id: ServerId; metadata: ServerMetadata}

// A provider sign-in in progress, for ten minutes and in memory: a restart asks to connect again.
type Pending = CallbackFlow &
	Destination & {generation: ConnectionGeneration; issuer: string; scope: string; userId: UserId; verifier: string}

type Commit = (publish: Effect.Effect<void, AuthError>) => Effect.Effect<boolean, AuthError>
type Discover = (target: ServerIdentity, commit: Commit) => Effect.Effect<boolean, AuthError>

export const authorizeConnect = Effect.fnUntraced(function* <E, R>(
	identify: Effect.Effect<User, AuthError>,
	read: Effect.Effect<ConnectParams, E, R>
) {
	return {admin: yield* requireAdmin(yield* identify, 'Only an admin can manage MCP servers'), params: yield* read}
})

type TokenRejection = typeof TokenRejection.Type
const TokenRejection = Schema.Struct({error: Schema.Literal('invalid_grant')})

// fallow-ignore-next-line unused-export -- The refresh test classifies provider bodies without an OAuth server.
export function invalidRefresh(status: number, rejected: unknown) {
	return Array.contains([400, 401], status) && Schema.is(TokenRejection)(rejected)
}

function rejectedRefresh(error: HttpClientError.HttpClientError) {
	if (!(error.reason instanceof HttpClientError.StatusCodeError)) return Effect.succeed(false)
	const response = error.reason.response
	if (!Array.contains([400, 401], response.status)) return Effect.succeed(false)
	return pipe(response.json, Effect.option, Effect.map(Option.exists(body => invalidRefresh(response.status, body))))
}

export class Grants extends Context.Service<
	Grants,
	{
		readonly begin: (
			params: ConnectParams,
			user: Admin,
			discover: Discover
		) => Effect.Effect<{flow: Option.Option<{cookie: string; state: ConnectionOAuthState}>; url: string}, AuthError>
		// `route` is the server id a registered client's callback carries; the metadata document's callback carries none.
		readonly complete: (
			params: Callback,
			route: Option.Option<ServerId>,
			user: Admin,
			cookie: string,
			discover: Discover
		) => Effect.Effect<string, AuthError>
		readonly token: (
			id: ServerId,
			generation: ConnectionGeneration,
			rejectedToken: Option.Option<string>
		) => Effect.Effect<string, AuthError>
	}
>()('@deslop/gateway/grants/server/Grants') {
	// Publishing a newer sign-in cannot slip between the callback's final check and credential commit.
	static readonly makeSignIns = Effect.gen(function* () {
		const newest = yield* Ref.make(HashMap.empty<ServerId, ConnectionOAuthState>())
		const locks = yield* RcMap.make({lookup: (_id: ServerId) => Semaphore.make(1)})
		function withGuard<A, E, R>(id: ServerId, action: Effect.Effect<A, E, R>) {
			return Effect.scoped(Effect.flatMap(RcMap.get(locks, id), lock => Semaphore.withPermit(lock, action)))
		}
		function latest(id: ServerId) {
			return Effect.map(Ref.get(newest), HashMap.get(id))
		}
		function isNewest(id: ServerId, state: ConnectionOAuthState) {
			return Effect.map(latest(id), Option.contains(state))
		}
		return {
			commit: (
				id: ServerId,
				state: ConnectionOAuthState,
				authorize: Effect.Effect<void, AuthError>,
				current: Effect.Effect<boolean, AuthError> = Effect.succeed(true)
			) =>
				withGuard(
					id,
					Effect.gen(function* () {
						if (!(yield* isNewest(id, state))) return false
						if (!(yield* current)) return false
						yield* authorize
						return true
					})
				),
			isNewest,
			isSuperseded: (id: ServerId, state: ConnectionOAuthState) =>
				Effect.map(
					latest(id),
					Option.exists(other => other !== state)
				),
			// Reserve before the first provider read, never after it answers.
			start: <A extends {readonly state: ConnectionOAuthState}, E>(id: ServerId, issue: Effect.Effect<A, E>) =>
				withGuard(
					id,
					Effect.tap(issue, flow => Ref.update(newest, HashMap.set(id, flow.state)))
				)
		}
	})

	static readonly finishCallback = Effect.fnUntraced(function* <E, R>(
		params: Callback,
		route: Option.Option<ServerId>,
		flow: CallbackFlow,
		save: (code: OAuthCode) => Effect.Effect<boolean, E, R>
	) {
		// RFC 9700 §4.4.2: the answer must come from this server's authorization server, by its own callback or its issuer.
		const fromIssuer = Match.valueTags(flow.client, {
			Document: () => Option.isNone(route),
			Registered: () => Option.contains(route, flow.id)
		})
		if (!fromIssuer) {
			return yield* AuthError.make({message: 'The answer came from another authorization server'})
		}
		yield* Effect.try({
			catch: cause => AuthError.make({cause, message: 'The answer came from another authorization server'}),
			try: () =>
				validateAuthorizationResponseIssuer({
					expectedIssuer: flow.metadata.issuer,
					iss: Option.getOrUndefined(params.iss),
					issParameterSupported:
						OAuthClient.isAnyOf(['Document'])(flow.client) ||
						Option.contains(flow.metadata.authorization_response_iss_parameter_supported, true)
				})
		})
		const code = yield* pipe(
			params.code,
			Option.filter(() => Option.isNone(params.error)),
			Option.match({
				onNone: () => AuthError.make({message: 'The provider declined the connection'}),
				onSome: Effect.succeed
			})
		)
		return yield* save(code)
	})

	static readonly make = Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const connections = yield* Connections
		const origin = yield* gatewayUrl
		const callback = `${origin}/oauth/callback`
		const clientInfo = clientMetadata(origin)
		function clientIdOf(client: OAuthClient) {
			return Match.valueTags(client, {Document: () => clientInfo.client_id, Registered: found => found.clientId})
		}
		const findGrant = SqlSchema.findOneOption({
			Request: ConnectionGrant.fields.serverId,
			Result: ConnectionGrant,
			execute: id => sql`SELECT * FROM ${sql(ConnectionGrant.table)} WHERE serverId = ${id}`
		})
		// A grant whose refresh token the provider refused shows Expired until it is connected again; a token another call already renewed is left alone.
		const endGrant = SqlSchema.findAll({
			Request: Schema.Struct({
				generation: ConnectionAddress.fields.generation,
				refreshToken: Schema.String,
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

		// Each server's token is read and refreshed one call at a time, so concurrent calls never spend its refresh token twice.
		const locks = yield* RcMap.make({lookup: (_id: ServerId) => Semaphore.make(1)})
		const fetch = yield* FetchHttpClient.Fetch
		const http = HttpClient.withScope(HttpClient.filterStatusOk(yield* HttpClient.HttpClient))
		const browser = yield* makeFlow
		const expired = AuthError.make({message: 'The connection expired; connect it again'})
		const pending = yield* Cache.make<ConnectionOAuthState, Pending, AuthError>({
			capacity: 64,
			lookup: () => Effect.fail(expired),
			timeToLive: flowLifetime
		})
		const callbacks = yield* Semaphore.make(1)
		const signIns = yield* Grants.makeSignIns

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
			const token = yield* pipe(
				HttpClientRequest.post(issued.tokenEndpoint),
				HttpClientRequest.bodyUrlParams({...params, client_id: issued.clientId, resource: connection.url}),
				http.execute,
				Effect.flatMap(HttpClientResponse.schemaBodyJson(Token)),
				Effect.tapErrorTag('HttpClientError', cause =>
					Option.match(spent, {
						onNone: () => Effect.void,
						onSome: Effect.fnUntraced(function* (refreshToken) {
							if (!(yield* rejectedRefresh(cause))) return
							yield* pipe(
								endGrant({generation: connection.generation, refreshToken, serverId: connection.id}),
								Effect.tap(rows => {
									if (Array.isReadonlyArrayEmpty(rows)) return Effect.void
									return sql.afterCommit(reactivity.invalidate(['connections']))
								}),
								sql.withTransaction,
								asStorageAuthError
							)
						})
					})
				),
				Effect.scoped,
				Effect.timeout(Duration.seconds(20))
			)
			return {
				accessToken: token.access_token,
				clientId: issued.clientId,
				expiresAt: DateTime.addDuration(
					yield* DateTime.now,
					Option.getOrElse(token.expires_in, () => Duration.hours(1))
				),
				// A refresh answer may leave the refresh token out, which keeps the one it spent.
				refreshToken: Option.orElse(token.refresh_token, () => Option.map(spent, Redacted.make)),
				serverId: connection.id,
				tokenEndpoint: issued.tokenEndpoint
			}
		})

		function commitFor(connection: ConnectionState, state: ConnectionOAuthState) {
			const current = pipe(
				connections.get(connection.id),
				Effect.option,
				Effect.map(
					Option.exists(
						latest =>
							latest.generation === connection.generation &&
							latest.mode === connection.mode &&
							Equal.equals(latest.issuer, connection.issuer) &&
							Equal.equals(latest.scope, connection.scope)
					)
				)
			)
			return (publish: Parameters<Commit>[0]) => signIns.commit(connection.id, state, publish, current)
		}

		// Only the fixed reason reaches the connection or the log.
		const failAttempt = Effect.fnUntraced(function* (connection: ServerIdentity, commit: Commit, cause: unknown) {
			const reason = describe(cause)
			yield* Effect.logWarning(`The MCP connection could not be completed: ${failureMessage(reason)}`)
			const reported = yield* commit(
				connections.change(connection.id, connection.generation, () => ({error: Option.some(reason)}))
			)
			return Boolean.match(reported, {
				onFalse: Function.constant('superseded' as const),
				onTrue: Function.constant('failed' as const)
			})
		})

		const discoverOutcome = Effect.fnUntraced(function* (target: ServerIdentity, commit: Commit, discover: Discover) {
			const discovered = yield* Effect.result(discover(target, commit))
			if (Result.isFailure(discovered)) return 'failed' as const
			if (discovered.success) return 'connected' as const
			return 'superseded' as const
		})

		return Grants.of({
			begin: Effect.fn('Grants.begin')(
				function* (params: ConnectParams, user: Admin, discover: Discover) {
					const back = {id: params.id, native: params.native === '1', period: params.period}
					const signed = yield* signIns.start(params.id, browser.seal({...back, userId: user.id}))
					const connection = Option.getOrUndefined(yield* Effect.option(connections.get(params.id)))
					if (connection === undefined) return {flow: Option.none(), url: destination(back, 'failed')}
					const commit = commitFor(connection, signed.state)
					const oauth = Option.getOrUndefined(Option.all({issuer: connection.issuer, scope: connection.scope}))
					if (oauth === undefined) {
						const outcome = yield* discoverOutcome(connection, commit, discover)
						return {flow: Option.none(), url: destination(back, outcome)}
					}

					const started = yield* pipe(
						Effect.gen(function* () {
							const metadata = yield* currentMetadata(fetch, oauth.issuer)
							// Each connection registers anew and keeps its grant until the new client has tokens.
							const client = yield* Option.match(metadata.registration_endpoint, {
								onNone: Effect.fnUntraced(function* () {
									yield* connectable(metadata)
									return OAuthClient.cases.Document.make({})
								}),
								onSome: Effect.fnUntraced(function* (endpoint) {
									return yield* pipe(
										HttpClientRequest.post(endpoint),
										HttpClientRequest.schemaBodyJson(RegistrationBody)({
											...Struct.omit(clientInfo, ['client_id']),
											redirect_uris: [`${callback}/${params.id}`]
										}),
										Effect.flatMap(request => http.execute(request)),
										Effect.flatMap(HttpClientResponse.schemaBodyJson(Registration)),
										Effect.map(found => OAuthClient.cases.Registered.make({clientId: found.client_id})),
										Effect.scoped
									)
								})
							})
							const authorization = yield* startFlow(metadata, {
								clientId: clientIdOf(client),
								redirectUrl: Match.valueTags(client, {
									Document: () => callback,
									Registered: () => `${callback}/${params.id}`
								}),
								resource: connection.url,
								scope: oauth.scope,
								state: signed.state
							})
							const published = yield* commit(
								Cache.set(pending, signed.state, {
									...back,
									...oauth,
									client,
									generation: connection.generation,
									metadata,
									userId: user.id,
									verifier: authorization.codeVerifier
								})
							)
							if (!published) return {flow: Option.none(), url: destination(back, 'superseded')}
							return {flow: Option.some(signed), url: authorization.authorizationUrl.href}
						}),
						Effect.timeout(Duration.seconds(20)),
						Effect.result
					)
					if (Result.isSuccess(started)) return started.success
					return {flow: Option.none(), url: destination(back, yield* failAttempt(connection, commit, started.failure))}
				},
				Effect.mapError(connectionFailure('Cannot connect this MCP'))
			),
			complete: Effect.fn('Grants.complete')(
				function* (params: Callback, route: Option.Option<ServerId>, user: Admin, cookie: string, discover: Discover) {
					const target = Option.getOrUndefined(yield* browser.verify(params.state, cookie, user.id, route))
					if (target === undefined) return yield* expired
					// Only the owner can take the flow, once, whatever the provider answered.
					const flow = yield* pipe(
						Effect.gen(function* () {
							const found = Option.getOrUndefined(yield* Cache.getOption(pending, params.state))
							if (found === undefined) return undefined
							if (found.userId !== user.id) return yield* expired
							yield* Cache.invalidate(pending, params.state)
							return found
						}),
						Effect.uninterruptible,
						Semaphore.withPermit(callbacks)
					)
					if (flow === undefined) {
						// The browser's return never reconstructs an authorization exchange.
						if (yield* signIns.isSuperseded(target.id, params.state)) return destination(target, 'superseded')
						return destination(target, 'failed')
					}
					const connection = Option.getOrUndefined(yield* Effect.option(connections.get(flow.id)))
					if (
						connection === undefined ||
						flow.generation !== connection.generation ||
						connection.mode !== 'oauth' ||
						!Option.contains(connection.issuer, flow.issuer) ||
						!Option.contains(connection.scope, flow.scope) ||
						!(yield* signIns.isNewest(flow.id, params.state))
					) {
						return destination(flow, 'superseded')
					}
					const commit = commitFor(connection, params.state)
					const grant = yield* Effect.result(
						pipe(
							Grants.finishCallback(
								params,
								route,
								flow,
								Effect.fnUntraced(function* (code) {
									const renewed = yield* exchange(
										connection,
										{clientId: clientIdOf(flow.client), tokenEndpoint: flow.metadata.token_endpoint},
										{
											code,
											code_verifier: flow.verifier,
											grant_type: 'authorization_code',
											redirect_uri: Match.valueTags(flow.client, {
												Document: () => callback,
												Registered: () => `${callback}/${connection.id}`
											})
										}
									)
									// A refresh already in flight cannot land after these new tokens.
									return yield* Semaphore.withPermit(
										yield* RcMap.get(locks, connection.id),
										commit(connections.authorize(connection.generation, renewed, true))
									)
								})
							),
							Effect.scoped,
							Effect.timeout(Duration.seconds(30))
						)
					)
					if (Result.isFailure(grant)) {
						return destination(flow, yield* failAttempt(connection, commit, grant.failure))
					}
					if (!grant.success) return destination(flow, 'superseded')
					return destination(flow, yield* discoverOutcome(connection, commit, discover))
				},
				Effect.mapError(connectionFailure('Cannot finish the connection'))
			),
			token: Effect.fn('Grants.token')(
				function* (id: ServerId, generation: ConnectionGeneration, rejectedToken: Option.Option<string>) {
					// The grant is read under its server's lock, so a call that waited sees the token the one before it saved.
					return yield* Semaphore.withPermit(
						yield* RcMap.get(locks, id),
						Effect.timeout(
							Effect.gen(function* () {
								const connection = yield* connections.target(id)
								if (connection.generation !== generation) {
									return yield* AuthError.make({message: 'This MCP connection was replaced.'})
								}
								const now = yield* DateTime.now
								return yield* Option.match(yield* asStorageAuthError(findGrant(id)), {
									onNone: () => Effect.fail(AuthError.make({message: `Connect ${connection.name} on ${origin}`})),
									onSome: grant => {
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
											return Effect.succeed(access)
										}
										return Option.match(grant.refreshToken, {
											onNone: () =>
												Effect.fail(
													AuthError.make({message: `Reconnect ${connection.name}; its authorization expired`})
												),
											onSome: Effect.fnUntraced(function* (refresh) {
												const renewed = yield* exchange(connection, grant, {
													grant_type: 'refresh_token',
													refresh_token: Redacted.value(refresh)
												})
												yield* connections.authorize(generation, renewed, false)
												return Redacted.value(renewed.accessToken)
											})
										})
									}
								})
							}),
							Duration.seconds(20)
						)
					)
				},
				Effect.scoped,
				Effect.mapError(connectionFailure('Cannot refresh this MCP; reconnect it from the MCP page'))
			)
		})
	})

	static readonly layer = Layer.effect(Grants, Grants.make)
}
