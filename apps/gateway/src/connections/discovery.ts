import {Array, Effect, Option, Schema, String, pipe} from 'effect'

import {McpSchema} from 'effect/ai'
import {FetchHttpClient, Headers, HttpClient, HttpClientRequest} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {AuthError, AuthReason, ON_BEHALF_HEADER} from '@deslop/runtime/shared/auth'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import type {Connection, ConnectionTarget} from './contract.ts'
import {serverIcons} from './metadata.ts'

import {ServerMetadata, connectable} from '#grants/contract.ts'
import {challenge, discoverProvider} from '#grants/provider.ts'
import {Upstreams} from '#upstreams/server.ts'

// What an address answers to: a Deslop server takes the caller's identity, a public one needs nothing, and a provider with OAuth is read for its authorization server.
export const makeDiscovery = Effect.gen(function* () {
	const auth = yield* Auth
	const upstreams = yield* Upstreams
	const fetch = yield* FetchHttpClient.Fetch
	const http = yield* Effect.context<HttpClient.HttpClient>()

	const available = Effect.fnUntraced(function* (
		initial: ConnectionTarget,
		access: Headers.Headers,
		options: {readonly own: boolean}
	) {
		const found = yield* upstreams.use(
			Effect.succeed({headers: access, url: initial.url}),
			Effect.fnUntraced(function* (client) {
				yield* client.listTools()
				return {info: client.serverInfo, instructions: client.instructions}
			}),
			Option.none()
		)
		return {
			...initial,
			error: Option.none(),
			icons: serverIcons(found.info),
			instructions: found.instructions,
			issuer: Option.none(),
			mode: options.own ? ('deslop' as const) : ('public' as const),
			name: pipe(
				Option.map(found.info, server => server.name),
				Option.map(String.trim),
				Option.filter(String.isNonEmpty),
				Option.getOrElse(() => initial.name)
			),
			scope: Option.none(),
			// Registration filters collisions before it publishes a count and names.
			tools: 0
		} satisfies Omit<typeof Connection.insert.Type, 'addedAt'>
	})
	return Effect.fnUntraced(function* (initial: ConnectionTarget, headers: Headers.Headers, parent: string) {
		const target = new URL(initial.url)
		const own =
			target.protocol === 'https:' && String.isNonEmpty(parent) && String.endsWith(target.hostname, `.${parent}`)
		const access = yield* own
			? Effect.map(auth.user(headers), user => Headers.fromInput({[ON_BEHALF_HEADER]: user.id}))
			: Effect.succeed(Headers.empty)

		if (own) return yield* available(initial, access, {own})
		const request = yield* pipe(
			HttpClientRequest.post(initial.url, {
				headers: {accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18'}
			}),
			HttpClientRequest.schemaBodyJson(McpSchema.JsonRpcRequest)({
				id: 1,
				jsonrpc: '2.0',
				method: 'tools/list',
				params: {}
			})
		)
		// Only the advertised challenge matters, even on a non-success status; the body is released unread before discovery.
		const advertised = yield* fetchDecoded(request, response => Effect.succeed(challenge(response)), '20 seconds').pipe(
			Effect.provideService(HttpClient.TracerPropagationEnabled, false),
			Effect.provideContext(http)
		)
		const discovery = yield* discoverProvider(fetch, initial.url, advertised)
		const resourceMetadata = Option.fromUndefinedOr(discovery.resourceMetadata)

		if (Option.exists(resourceMetadata, metadata => metadata.resource !== initial.url)) {
			return yield* AuthError.make({
				cause: Option.none(),
				message: 'The MCP metadata names a different resource URL.',
				reason: AuthReason.cases.Failed.make({})
			})
		}
		if (discovery.authorizationServerMetadata === undefined) return yield* available(initial, access, {own})
		const metadata = yield* Schema.decodeUnknownEffect(ServerMetadata)(discovery.authorizationServerMetadata)
		yield* connectable(metadata)
		return {
			...initial,
			error: Option.none(),
			icons: [],
			instructions: Option.none(),
			issuer: Option.some(metadata.issuer),
			mode: 'oauth',
			name: pipe(
				resourceMetadata,
				Option.flatMap(found => Option.fromUndefinedOr(found.resource_name)),
				Option.map(String.trim),
				Option.filter(String.isNonEmpty),
				Option.getOrElse(() => initial.name)
			),
			scope: Option.some(
				advertised.scope ??
					pipe(
						resourceMetadata,
						Option.flatMap(found => Option.fromUndefinedOr(found.scopes_supported)),
						Option.getOrElse(() => []),
						Array.join(' ')
					)
			),
			tools: 0
		} satisfies Omit<typeof Connection.insert.Type, 'addedAt'>
	})
})
