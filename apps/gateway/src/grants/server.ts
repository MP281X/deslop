import {
	Cache,
	Duration,
	Context,
	Effect,
	Equal,
	HashMap,
	Layer,
	Match,
	Option,
	Predicate,
	Redacted,
	Ref,
	Result,
	Semaphore
} from 'effect'

import {validateAuthorizationResponseIssuer} from '@modelcontextprotocol/client'
import {FetchHttpClient} from 'effect/http'
import type {HttpClient} from 'effect/http'

import type {Admin, UserId} from '@deslop/runtime/shared/auth'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import type {Callback, ConnectParams, ConnectionOAuthState, OAuthCode, ServerMetadata} from './contract.ts'
import {GrantOwner, OAuthClient} from './contract.ts'
import {Destination, destination, flowLifetime, makeFlow} from './flow.ts'
import {currentMetadata, registration, startFlow} from './provider.ts'
import {makeTokens} from './tokens.ts'

import type {ConnectionGeneration, ConnectionState, ServerId, ServerIdentity, ServerUrl} from '#connections/contract.ts'
import {FailureReason, failureMessage} from '#connections/contract.ts'
import {connectionFailure, describe} from '#connections/failure.ts'
import type {ConnectionFailure} from '#connections/failure.ts'
import {clientMetadata} from '#connections/metadata.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'

export type CallbackFlow = {client: OAuthClient; id: ServerId; metadata: ServerMetadata}

// A provider sign-in in progress, for ten minutes and in memory: a restart asks to connect again.
type Pending = CallbackFlow & {
	back: Destination
	generation: ConnectionGeneration
	issuer: ServerUrl
	scope: string
	userId: UserId
	verifier: Redacted.Redacted
}

type Commit = (publish: Effect.Effect<void, AuthError>) => Effect.Effect<boolean, AuthError>
type Discover = (target: ServerIdentity, commit: Commit) => Effect.Effect<boolean, AuthError>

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
		readonly refused: (
			id: ServerId,
			generation: ConnectionGeneration,
			rejectedToken: string
		) => Effect.Effect<void, AuthError>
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
		const withGuard = yield* keyedLock<ServerId>()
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

		const invalid = AuthError.make({
			cause: Option.some(FailureReason.cases.InvalidCallback.make({})),
			message: 'The answer did not match this authorization server',
			reason: AuthReason.cases.Failed.make({})
		})
		if (
			!Match.valueTags(flow.client, {
				Document: () => Option.isNone(route),
				Registered: () => Option.contains(route, flow.id)
			}) ||
			Option.isSome(params.code) === Option.isSome(params.error)
		) {
			return yield* invalid
		}
		yield* Effect.try({
			catch: () => invalid,
			try: () =>
				validateAuthorizationResponseIssuer({
					expectedIssuer: flow.metadata.issuer,
					iss: Option.getOrUndefined(params.iss),
					issParameterSupported:
						OAuthClient.isAnyOf(['Document'])(flow.client) ||
						Option.contains(flow.metadata.authorization_response_iss_parameter_supported, true)
				})
		})
		if (Option.isNone(params.code)) {
			return yield* AuthError.make({
				cause: Option.some(FailureReason.cases.AuthorizationDeclined.make({})),
				message: 'The provider declined the connection',
				reason: AuthReason.cases.Failed.make({})
			})
		}
		return yield* save(params.code.value)
	})

	static readonly make = Effect.gen(function* () {
		const connections = yield* Connections
		const origin = yield* gatewayUrl
		const callback = `${origin}/oauth/callback`
		const clientInfo = clientMetadata(origin)
		function clientIdOf(client: OAuthClient) {
			return Match.valueTags(client, {Document: () => clientInfo.client_id, Registered: found => found.clientId})
		}
		// A registered client answers at its own server's callback, the metadata document's at the shared one.
		function redirectOf(client: OAuthClient, id: ServerId) {
			return Match.valueTags(client, {Document: () => callback, Registered: () => `${callback}/${id}`})
		}
		const tokens = yield* makeTokens
		const fetch = yield* FetchHttpClient.Fetch
		const http = yield* Effect.context<HttpClient.HttpClient>()
		const browser = yield* makeFlow
		const expired = AuthError.make({
			message: 'The connection expired; connect it again',
			reason: AuthReason.cases.Failed.make({})
		})
		const pending = yield* Cache.make<ConnectionOAuthState, Pending, AuthError>({
			capacity: 64,
			lookup: () => Effect.fail(expired),
			timeToLive: flowLifetime
		})
		const callbacks = yield* Semaphore.make(1)
		const signIns = yield* Grants.makeSignIns

		function commitFor(connection: ConnectionState, state: ConnectionOAuthState) {
			const current = connections
				.get(connection.id)
				.pipe(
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
		const failAttempt = Effect.fnUntraced(function* (
			connection: ServerIdentity,
			commit: Commit,
			cause: ConnectionFailure
		) {
			const reason = describe(cause)
			yield* Effect.logWarning(`The MCP connection could not be completed: ${failureMessage(reason)}`)

			return (yield* commit(
				connections.change(connection.id, connection.generation, () => ({error: Option.some(reason)}))
			))
				? ('failed' as const)
				: ('superseded' as const)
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
					const back = Destination.make({
						id: params.id,
						native: Option.contains(params.native, '1'),
						period: params.period
					})
					const signed = yield* signIns.start(params.id, browser.seal(back, user.id))
					const connection = Option.getOrUndefined(yield* Effect.option(connections.get(params.id)))
					if (Predicate.isUndefined(connection)) return {flow: Option.none(), url: destination(back, 'failed')}
					const commit = commitFor(connection, signed.state)
					const oauth = Option.getOrUndefined(Option.all({issuer: connection.issuer, scope: connection.scope}))
					if (Predicate.isUndefined(oauth)) {
						const outcome = yield* discoverOutcome(connection, commit, discover)
						return {flow: Option.none(), url: destination(back, outcome)}
					}

					const started = yield* Effect.gen(function* () {
						const metadata = yield* currentMetadata(fetch, oauth.issuer)
						// Each connection registers anew and keeps its grant until the new client has tokens.
						const client = yield* Effect.provideContext(
							registration(metadata, clientInfo, `${callback}/${params.id}`),
							http
						)
						const authorization = yield* startFlow(metadata, {
							clientId: clientIdOf(client),
							redirectUrl: redirectOf(client, params.id),
							resource: connection.url,
							scope: oauth.scope,
							state: signed.state
						})

						if (
							!(yield* commit(
								Cache.set(pending, signed.state, {
									back,
									client,
									generation: connection.generation,
									id: params.id,
									issuer: oauth.issuer,
									metadata,
									scope: oauth.scope,
									userId: user.id,
									verifier: Redacted.make(authorization.codeVerifier)
								})
							))
						) {
							return {flow: Option.none(), url: destination(back, 'superseded')}
						}
						return {flow: Option.some(signed), url: authorization.authorizationUrl.href}
					}).pipe(Effect.timeout(Duration.seconds(20)), Effect.result)
					if (Result.isSuccess(started)) return started.success
					return {flow: Option.none(), url: destination(back, yield* failAttempt(connection, commit, started.failure))}
				},
				Effect.mapError(connectionFailure('Cannot connect this MCP'))
			),
			complete: Effect.fn('Grants.complete')(
				function* (params: Callback, route: Option.Option<ServerId>, user: Admin, cookie: string, discover: Discover) {
					const target = Option.getOrUndefined(yield* browser.verify(params.state, cookie, user.id, route))
					if (Predicate.isUndefined(target)) return yield* expired
					// Only the owner can take the flow, once, whatever the provider answered.
					const flow = yield* Effect.gen(function* () {
						const found = Option.getOrUndefined(yield* Cache.getOption(pending, params.state))
						if (Predicate.isUndefined(found)) return undefined
						if (found.userId !== user.id) return yield* expired
						yield* Cache.invalidate(pending, params.state)
						return found
					}).pipe(Effect.uninterruptible, Semaphore.withPermit(callbacks))
					if (Predicate.isUndefined(flow)) {
						// The browser's return never reconstructs an authorization exchange.
						if (yield* signIns.isSuperseded(target.id, params.state)) return destination(target, 'superseded')
						return destination(target, 'failed')
					}
					const connection = Option.getOrUndefined(yield* Effect.option(connections.get(flow.id)))
					if (
						Predicate.isUndefined(connection) ||
						flow.generation !== connection.generation ||
						connection.mode !== 'oauth' ||
						!Option.contains(connection.issuer, flow.issuer) ||
						!Option.contains(connection.scope, flow.scope) ||
						!(yield* signIns.isNewest(flow.id, params.state))
					) {
						return destination(flow.back, 'superseded')
					}
					const commit = commitFor(connection, params.state)
					const grant = yield* Effect.result(
						Effect.timeout(
							Grants.finishCallback(
								params,
								route,
								flow,
								Effect.fnUntraced(function* (code) {
									const renewed = yield* tokens.exchange(
										connection,
										{clientId: clientIdOf(flow.client), tokenEndpoint: flow.metadata.token_endpoint},
										{
											code,
											code_verifier: flow.verifier,
											grant_type: 'authorization_code',
											redirect_uri: redirectOf(flow.client, connection.id)
										}
									)
									// No renewal starts while these tokens land, and one already in flight finds its claim replaced and leaves them.
									return yield* tokens.lock(
										connection.id,
										commit(
											connections.connect(
												GrantOwner.make({
													generation: connection.generation,
													id: connection.id,
													issuer: flow.issuer,
													scope: flow.scope
												}),
												renewed
											)
										)
									)
								})
							),
							Duration.seconds(30)
						)
					)
					if (Result.isFailure(grant)) {
						return destination(flow.back, yield* failAttempt(connection, commit, grant.failure))
					}
					if (!grant.success) return destination(flow.back, 'superseded')
					return destination(flow.back, yield* discoverOutcome(connection, commit, discover))
				},
				Effect.mapError(connectionFailure('Cannot finish the connection'))
			),
			refused: tokens.refused,
			token: tokens.token
		})
	})

	static readonly layer = Layer.effect(Grants, Grants.make)
}
