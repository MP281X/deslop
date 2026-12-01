import {Array, Effect, Option, Schema} from 'effect'
import type {Context} from 'effect'

import {
	discoverAuthorizationServerMetadata,
	discoverOAuthServerInfo,
	extractWWWAuthenticateParams,
	startAuthorization,
	validateAuthorizationResponseIssuer
} from '@modelcontextprotocol/client'
import type {FetchHttpClient, HttpClientResponse} from 'effect/http'

import {AuthError} from '@deslop/runtime/shared/auth'

import {ServerMetadata} from './contract.ts'
import type {ConnectionOAuthState} from './contract.ts'

import {UpstreamError} from '#connections/contract.ts'
import {discoveryFetch} from '#network/server.ts'

// The SDK parser reads only this header. The probe's scoped response never hands its body to the SDK.
export function challenge(response: HttpClientResponse.HttpClientResponse) {
	return extractWWWAuthenticateParams(
		new Response(undefined, {headers: {'www-authenticate': response.headers['www-authenticate'] ?? ''}})
	)
}

export const discoverProvider = Effect.fnUntraced(function* (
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
export const currentMetadata = Effect.fnUntraced(function* (
	fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>,
	issuer: string
) {
	const metadata = yield* Schema.decodeUnknownEffect(ServerMetadata)(
		yield* Effect.tryPromise({
			catch: cause => UpstreamError.make({cause}),
			try: signal => discoverAuthorizationServerMetadata(issuer, {fetchFn: discoveryFetch(fetch, signal)})
		})
	)
	if (!Option.exists(metadata.code_challenge_methods_supported, methods => Array.contains(methods, 'S256'))) {
		return yield* AuthError.make({message: 'The provider must advertise S256 PKCE and safe authorization endpoints.'})
	}
	return metadata
})

export const startFlow = Effect.fnUntraced(function* (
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

export {validateAuthorizationResponseIssuer}
