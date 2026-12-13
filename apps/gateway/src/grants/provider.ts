import {Array, Duration, Effect, Option, Predicate, Schema, Struct, pipe} from 'effect'
import type {Context} from 'effect'

import {
	discoverAuthorizationServerMetadata,
	discoverOAuthServerInfo,
	extractWWWAuthenticateParams,
	startAuthorization
} from '@modelcontextprotocol/client'
import type {FetchHttpClient} from 'effect/http'
import {HttpClientRequest, HttpClientResponse} from 'effect/http'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {ServerMetadata, connectable, Registration, RegistrationBody, OAuthClient} from './contract.ts'
import type {ConnectionOAuthState} from './contract.ts'

import {FailureReason, UpstreamError} from '#connections/contract.ts'
import type {clientMetadata} from '#connections/metadata.ts'
import {discoveryFetch} from '#network/server.ts'

// The SDK parser reads only this header. The probe's scoped response never hands its body to the SDK.
export function challenge(response: HttpClientResponse.HttpClientResponse) {
	return extractWWWAuthenticateParams(
		new Response(undefined, {headers: {'www-authenticate': response.headers['www-authenticate'] ?? ''}})
	)
}

export const discoverProvider = Effect.fn('Provider.discoverProvider')(function* (
	fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>,
	url: string,
	advertised: ReturnType<typeof challenge>
) {
	return yield* Effect.tryPromise({
		catch: cause => UpstreamError.make({cause}),
		try: signal =>
			discoverOAuthServerInfo(url, {
				fetchFn: discoveryFetch(fetch, signal),
				...Option.match(Option.fromUndefinedOr(advertised.resourceMetadataUrl), {
					onNone: () => ({}),
					onSome: metadataUrl => ({resourceMetadataUrl: metadataUrl})
				})
			})
	})
})

// The provider's current capabilities, which must include S256 PKCE.
export const currentMetadata = Effect.fn('Provider.currentMetadata')(function* (
	fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>,
	issuer: string
) {
	const metadata = yield* Schema.decodeUnknownEffect(ServerMetadata)(
		yield* Effect.tryPromise({
			catch: cause => UpstreamError.make({cause}),
			try: signal => discoverAuthorizationServerMetadata(issuer, {fetchFn: discoveryFetch(fetch, signal)})
		})
	)
	if (metadata.issuer !== issuer) {
		return yield* AuthError.make({
			cause: Option.some(FailureReason.cases.InvalidCallback.make({})),
			message: 'Authorization server issuer changed',
			reason: AuthReason.cases.Failed.make({})
		})
	}
	if (!Option.exists(metadata.code_challenge_methods_supported, methods => Array.contains(methods, 'S256'))) {
		return yield* AuthError.make({
			message: 'The provider must advertise S256 PKCE and safe authorization endpoints.',
			reason: AuthReason.cases.Failed.make({})
		})
	}
	return metadata
})

export const startFlow = Effect.fn('Provider.startFlow')(function* (
	metadata: ServerMetadata,
	request: {
		readonly clientId: string
		readonly redirectUrl: string
		readonly resource: string
		readonly scope: string
		readonly state: ConnectionOAuthState
	}
) {
	const encodedMetadata = yield* Schema.encodeEffect(ServerMetadata)(metadata)
	return yield* Effect.tryPromise({
		catch: cause => UpstreamError.make({cause}),
		try: () =>
			startAuthorization(metadata.issuer, {
				clientInformation: {client_id: request.clientId},
				metadata: {
					...encodedMetadata,
					code_challenge_methods_supported: [...(encodedMetadata.code_challenge_methods_supported ?? [])],
					response_types_supported: [...(encodedMetadata.response_types_supported ?? [])]
				},
				redirectUrl: request.redirectUrl,
				resource: request.resource,
				scope: request.scope,
				state: request.state
			})
	})
})

export const registration = Effect.fn('Provider.registration')(function* (
	metadata: ServerMetadata,
	clientInfo: ReturnType<typeof clientMetadata>,
	redirect: string
) {
	const endpoint = Option.getOrUndefined(metadata.registration_endpoint)
	if (Predicate.isUndefined(endpoint)) {
		yield* connectable(metadata)
		return OAuthClient.cases.Document.make({})
	}
	const registered = yield* pipe(
		HttpClientRequest.post(endpoint),
		HttpClientRequest.schemaBodyJson(RegistrationBody)(
			RegistrationBody.make({...Struct.omit(clientInfo, ['client_id']), redirect_uris: [redirect]})
		),
		Effect.flatMap(request =>
			fetchDecoded(
				request,
				response =>
					Effect.flatMap(HttpClientResponse.filterStatusOk(response), HttpClientResponse.schemaBodyJson(Registration)),
				Duration.seconds(20)
			)
		)
	)
	return OAuthClient.cases.Registered.make({clientId: registered.client_id})
})
