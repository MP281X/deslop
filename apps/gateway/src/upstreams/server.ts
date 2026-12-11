import type {Cause} from 'effect'
import {
	ByteSize,
	Context,
	Duration,
	Effect,
	Exit,
	Layer,
	Option,
	Predicate,
	RcMap,
	Result,
	Schema,
	Scope,
	Semaphore,
	pipe
} from 'effect'

import {McpClient, McpClientError, McpProtocol, McpSchema} from 'effect/ai'
import {FetchHttpClient, Headers, HttpClient, HttpClientRequest} from 'effect/http'

import type {AuthError} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import type {KeyedLock} from '@deslop/runtime/shared/keyed-lock'

import {connectLegacy, legacyRefused} from './sdk.ts'

import {UpstreamExchangeError} from '#connections/contract.ts'
import {describe} from '#connections/failure.ts'
import type {ClientError} from '#connections/failure.ts'

// Sampled healthy Scope handshakes took 24–173 ms; leave headroom within the 20 s discovery budget.
const SESSION_DEADLINE = Duration.seconds(10)
// An action still running after this is reported as possibly committed, never retried.
const ACTION_DEADLINE = Duration.minutes(5)

export type Upstream = {
	readonly callTool: (
		tool: McpSchema.Tool,
		args: Record<string, unknown>
	) => Effect.Effect<McpSchema.CallToolResult, ClientError>
	readonly expired: (error: ClientError | Cause.TimeoutError) => boolean
	readonly instructions: Option.Option<string>
	readonly listTools: () => Effect.Effect<readonly McpSchema.Tool[], ClientError>
	// An MCP App's page, which a tool names in its `_meta.ui.resourceUri`.
	readonly readResource: (uri: string) => Effect.Effect<McpSchema.ReadResourceResult, ClientError>
	readonly serverInfo: Option.Option<McpSchema.Implementation>
}

function failureOf(error: ClientError | Cause.TimeoutError, options: {readonly expired: boolean}) {
	return UpstreamExchangeError.make({
		expired: options.expired,
		reason: describe(error),
		unauthorized:
			legacyRefused(error) ||
			(Predicate.isTagged(error, 'McpClientError') &&
				Schema.is(McpClientError.HttpError)(error.reason) &&
				error.reason.status === 401)
	})
}

const accessHeaders = Context.Reference<Headers.Headers>('gateway/UpstreamAccess', {defaultValue: () => Headers.empty})

function unsupportedProtocol(error: McpClientError.McpClientError) {
	if (Schema.is(McpClientError.HttpError)(error.reason)) {
		// Older servers can reject the offered revision with a generic client error before negotiation.
		return (
			error.reason.status >= 400 &&
			error.reason.status < 500 &&
			error.reason.status !== 401 &&
			error.reason.status !== 403
		)
	}
	return (
		Schema.is(McpClientError.UnsupportedError)(error.reason) ||
		(Schema.is(McpClientError.ProtocolError)(error.reason) &&
			(error.reason.code === -32_601 || error.reason.code === McpSchema.UNSUPPORTED_PROTOCOL_VERSION_ERROR_CODE))
	)
}

const acquireSession = Effect.fnUntraced(function* <A, E>(
	sessions: RcMap.RcMap<string, A, E>,
	url: string,
	lock: KeyedLock<string>
) {
	const borrower = yield* Effect.scope
	const acquisition = yield* Scope.fork(sessions.scope)
	return yield* RcMap.get(sessions, url).pipe(
		Effect.provideService(Scope.Scope, acquisition),
		Effect.timeout(SESSION_DEADLINE),
		// The next borrower must not see the failed entry.
		Effect.onExitIf(Exit.isFailure, () => RcMap.invalidate(sessions, url)),
		acquiring => lock(url, acquiring),
		Effect.onExit(exit => {
			if (Exit.isSuccess(exit)) return Scope.addFinalizerExit(borrower, ended => Scope.close(acquisition, ended))
			// Start closing the abandoned lookup without waiting for its session DELETE.
			return Effect.asVoid(
				Effect.forkIn(Scope.close(acquisition, exit), sessions.scope, {startImmediately: true, uninterruptible: true})
			)
		})
	)
})

function negotiate<A, B, E, R, R2>(
	connect: (
		protocol: McpProtocol.ProtocolAdapter<McpClient.ProtocolVersion>
	) => Effect.Effect<A, McpClientError.McpClientError, R>,
	legacy: Effect.Effect<B, E, R2>
) {
	return connect(McpProtocol.v2026_07_28).pipe(
		Effect.catchIf(unsupportedProtocol, () => connect(McpProtocol.v2025_11_25)),
		Effect.catchIf(unsupportedProtocol, () => legacy)
	)
}

const makeConnector = Effect.gen(function* () {
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- the MCP client streams its own transport, bounded by maxMessageBytes
	const http = HttpClient.mapRequestEffect(yield* HttpClient.HttpClient, request =>
		Effect.map(accessHeaders, access => HttpClientRequest.setHeaders(request, access))
	)
	const fetch = yield* FetchHttpClient.Fetch
	// Some older peers reject both Effect revisions before negotiating with the SDK.
	return (url: string) =>
		negotiate(
			Effect.fnUntraced(function* (protocol: McpProtocol.ProtocolAdapter<McpClient.ProtocolVersion>) {
				const scope = yield* Scope.make()
				yield* Effect.addFinalizer(exit => Scope.close(scope, exit))
				const client = yield* McpClient.make({
					discoveryLimits: {maxItems: 1000, maxPages: 20},
					name: 'Deslop MCP gateway',
					version: '0.1.0'
				}).pipe(
					// A catalogue past these bounds is refused rather than held in memory.
					Effect.provideServiceEffect(
						McpClient.Transport,
						McpClient.http({maxMessageBytes: ByteSize.mebibytes(4), protocol, url})
					),
					Effect.provideService(HttpClient.HttpClient, http),
					Effect.provideService(Scope.Scope, scope),
					Effect.onExitIf(Exit.isFailure, exit => Scope.close(scope, exit))
				)
				return {
					callTool: (tool: McpSchema.Tool, args: Record<string, unknown>) => client.callTool({arguments: args, tool}),
					expired: (error: ClientError | Cause.TimeoutError) =>
						Predicate.isTagged(error, 'McpClientError') &&
						Schema.is(McpClientError.ClosedError)(error.reason) &&
						error.reason.sessionExpired === true,
					instructions: Option.fromUndefinedOr(client.instructions),
					listTools: () => client.listTools(),
					readResource: (uri: string) => client.readResource({uri}, {timeout: SESSION_DEADLINE}),
					serverInfo: Option.fromUndefinedOr(client.serverInfo)
				} satisfies Upstream
			}),
			connectLegacy(url, fetch, accessHeaders, ACTION_DEADLINE)
		)
})

const makeSessions = Effect.fnUntraced(function* (
	connect: (url: string) => Effect.Effect<Upstream, ClientError, Scope.Scope>
) {
	// One lock per URL guards opening and invalidating its session, never the remote call.
	const lock = yield* keyedLock<string>()
	// How many requests one upstream runs at once; the rest wait their turn inside the deadline.
	const slots = yield* RcMap.make({lookup: (_url: string) => Semaphore.make(8)})
	// A session no borrower has used for an hour ends, including sessions started by a failed Add.
	const sessions = yield* RcMap.make({idleTimeToLive: Duration.hours(1), lookup: connect})
	const execute = Effect.fnUntraced(function* <A>(
		authorize: Effect.Effect<{headers: Headers.Headers; url: string}, AuthError>,
		run: (upstream: Upstream) => Effect.Effect<A, ClientError>
	) {
		// Removal, replacement and expiry are checked again before a rejected session is reopened.
		const access = yield* authorize
		const session = yield* acquireSession(sessions, access.url, lock).pipe(
			Effect.provideService(accessHeaders, access.headers),
			Effect.mapError(error => failureOf(error, {expired: false}))
		)
		// A slow upstream action must not hold up discovery or another action.
		const result = yield* pipe(
			run(session),
			Semaphore.withPermit(yield* RcMap.get(slots, access.url)),
			Effect.timeout(ACTION_DEADLINE),
			Effect.provideService(accessHeaders, access.headers),
			Effect.result
		)
		if (Result.isSuccess(result)) return result.success
		const failure = failureOf(result.failure, {expired: session.expired(result.failure)})
		if (failure.expired || failure.unauthorized) {
			yield* lock(
				access.url,
				Effect.gen(function* () {
					// A delayed failure from an old session must not invalidate a newer one.
					if (Option.getOrUndefined(yield* RcMap.getOption(sessions, access.url)) === session) {
						yield* RcMap.invalidate(sessions, access.url)
					}
				})
			)
		}
		return yield* failure
	})
	return {
		forget: Effect.fn('Upstreams.forget')(function* (url: string) {
			yield* lock(url, RcMap.invalidate(sessions, url))
		}),
		use: Effect.fn('Upstreams.use')(function* <A>(
			authorize: Effect.Effect<{headers: Headers.Headers; url: string}, AuthError>,
			run: (upstream: Upstream) => Effect.Effect<A, ClientError>,
			// Replaces a refused bearer before the one retry a 401 earns; without it, a 401 is final.
			renew: Option.Option<Effect.Effect<void, AuthError>>
		) {
			// Only these two answers prove the request never ran, so either earns exactly one more try.
			const result = yield* Effect.result(execute(authorize, run))
			if (Result.isSuccess(result)) return result.success
			if (Schema.is(UpstreamExchangeError)(result.failure)) {
				if (result.failure.expired) return yield* execute(authorize, run)
				const replace = Option.getOrUndefined(renew)
				if (result.failure.unauthorized && replace !== undefined) {
					yield* replace
					return yield* execute(authorize, run)
				}
			}
			return yield* result.failure
		}, Effect.scoped)
	}
})

export class Upstreams extends Context.Service<Upstreams>()('@deslop/gateway/upstreams/server/Upstreams', {
	make: Effect.flatMap(makeConnector, makeSessions)
}) {
	static readonly layer = Layer.effect(Upstreams, Upstreams.make)

	static readonly acquireSession = acquireSession
	static readonly makeSessions = makeSessions
	static readonly negotiate = negotiate
}
