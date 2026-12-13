import {String, Array, Duration, Effect, HashMap, Option, Predicate, Ref, Schema, Tuple, pipe} from 'effect'
import type {Context, Cause} from 'effect'

import {Client, SdkHttpError, StreamableHTTPClientTransport} from '@modelcontextprotocol/client'
import type {Tool} from '@modelcontextprotocol/client'
import {McpSchema} from 'effect/ai'
import {Headers} from 'effect/http'
import type {FetchHttpClient} from 'effect/http'

import {FailureReason, UpstreamError, UpstreamExchangeError} from '#connections/contract.ts'
import {failureOf} from '#connections/failure.ts'
import type {ClientError} from '#connections/failure.ts'

// The SDK reserves Authorization in per-request headers; its Fetch boundary consumes this private header before sending.
const REQUEST_AUTHORIZATION = 'x-deslop-mcp-authorization'

// Some providers need automatic version negotiation; only this adapter uses the SDK's Promise transport.
export const connectLegacy = Effect.fn('Sdk.connectLegacy')(function* (
	url: string,
	fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>,
	accessHeaders: Effect.Effect<Headers.Headers>,
	actionDeadline: Duration.Duration
) {
	const initialHeaders = yield* accessHeaders
	const requestHeaders = Effect.map(accessHeaders, headers =>
		pipe(headers, Headers.remove('authorization'), Headers.set(REQUEST_AUTHORIZATION, headers['authorization'] ?? ''))
	)
	const connected = yield* Ref.make(false)
	const transport = new StreamableHTTPClientTransport(new URL(url), {
		fetch: (input, init) => {
			const headers = Headers.fromInput(init?.headers)
			return fetch(input, {
				...init,
				headers: Option.match(Option.fromUndefinedOr(headers[REQUEST_AUTHORIZATION]), {
					onNone: () => headers,
					onSome: bearer => {
						const outgoing = Headers.remove(headers, REQUEST_AUTHORIZATION)
						if (String.isEmpty(bearer)) return Headers.remove(outgoing, 'authorization')
						return Headers.set(outgoing, 'authorization', bearer)
					}
				})
			})
		},
		requestInit: {headers: initialHeaders, redirect: 'error'}
	})
	const sdk = yield* Effect.acquireRelease(
		Effect.sync(() => new Client({name: 'Deslop MCP gateway', version: '0.1.0'}, {versionNegotiation: {mode: 'auto'}})),
		Effect.fnUntraced(function* (acquired) {
			const ready = yield* Ref.get(connected)
			// A finished session says goodbye within a bound before closing.
			if (ready) {
				yield* Effect.tryPromise({
					catch: cause => UpstreamError.make({cause}),
					try: () => transport.terminateSession()
				}).pipe(
					Effect.timeout(Duration.seconds(3)),
					Effect.ignore({log: 'Warn', message: 'Cannot terminate the upstream MCP session'})
				)
			}
			yield* Effect.ignore(
				Effect.tryPromise({
					catch: cause => UpstreamError.make({cause}),
					try: () => {
						if (ready) return acquired.close()
						// The SDK does not own the transport while its negotiation probe is running.
						return transport.close()
					}
				}),
				{log: 'Warn', message: 'Cannot close the upstream MCP client'}
			)
		})
	)
	// The descriptors this session listed: a call that names its own never makes the SDK send it twice after a header mismatch.
	const descriptors = yield* Ref.make(HashMap.empty<string, Tool>())
	const list = Effect.fnUntraced(function* () {
		const headers = yield* requestHeaders
		const result = yield* Effect.tryPromise({
			catch: cause => UpstreamError.make({cause}),
			try: signal => sdk.listTools(undefined, {headers, signal})
		})
		yield* Ref.set(descriptors, HashMap.fromIterable(Array.map(result.tools, tool => Tuple.make(tool.name, tool))))
		return result.tools
	})
	yield* Effect.tryPromise({
		catch: cause => UpstreamError.make({cause}),
		try: signal => sdk.connect(transport, {signal})
	})
	function expired(error: ClientError | Cause.TimeoutError) {
		return (
			Predicate.isTagged(error, 'UpstreamError') &&
			error.cause instanceof SdkHttpError &&
			error.cause.status === 404 &&
			Predicate.isNotUndefined(transport.sessionId)
		)
	}
	const negotiated = {
		callTool: Effect.fnUntraced(function* (tool: McpSchema.Tool, args: Record<string, unknown>) {
			if (!HashMap.has(yield* Ref.get(descriptors), tool.name)) {
				yield* list().pipe(
					Effect.timeout(Duration.seconds(10)),
					Effect.mapError(error => failureOf(error, {dispatched: false, expired: expired(error)}))
				)
			}
			const known = Option.getOrUndefined(HashMap.get(yield* Ref.get(descriptors), tool.name))
			// The SDK may replay on header mismatch if the call has no explicit descriptor.
			if (Predicate.isUndefined(known)) {
				return yield* UpstreamExchangeError.make({
					expired: false,
					reason: FailureReason.cases.Unavailable.make({}),
					unauthorized: false,
					uncertain: false
				})
			}
			const headers = yield* requestHeaders
			return yield* Schema.decodeUnknownEffect(McpSchema.CallToolResult)(
				yield* Effect.tryPromise({
					catch: cause => UpstreamError.make({cause}),
					try: signal =>
						sdk.callTool(
							{arguments: args, name: tool.name},
							{headers, signal, timeout: Duration.toMillis(actionDeadline), toolDefinition: known}
						)
				})
			)
		}),
		// A session server answers 404 to an id it no longer knows.
		expired,
		instructions: Option.fromUndefinedOr(sdk.getInstructions()),
		listTools: Effect.fnUntraced(function* () {
			return yield* Schema.decodeUnknownEffect(Schema.Array(McpSchema.Tool))(
				Array.filter(yield* list(), tool => tool.execution?.taskSupport !== 'required')
			)
		}),
		readResource: Effect.fnUntraced(function* (uri: string) {
			const headers = yield* requestHeaders
			return yield* Schema.decodeUnknownEffect(McpSchema.ReadResourceResult)(
				yield* Effect.tryPromise({
					catch: cause => UpstreamError.make({cause}),
					try: signal => sdk.readResource({uri}, {headers, signal})
				})
			)
		}),
		serverInfo: yield* Option.match(Option.fromUndefinedOr(sdk.getServerVersion()), {
			onNone: () => Effect.succeedNone,
			onSome: server => Effect.asSome(Schema.decodeUnknownEffect(McpSchema.Implementation)(server))
		})
	}
	yield* Ref.set(connected, true)
	return negotiated
})
