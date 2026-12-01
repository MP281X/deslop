import {NodeHttpClient, NodeSocket} from '@effect/platform-node'

import {
	Array,
	Arbitrary,
	Boolean,
	Clock,
	ConfigProvider,
	Console,
	Context,
	Effect,
	FileSystem,
	Function,
	Inspectable,
	Layer,
	Option,
	Predicate,
	Record,
	Ref,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import type {Toolkit} from 'effect/ai'
import {HttpClient, HttpClientRequest, HttpClientResponse, HttpMethod, HttpRouter, HttpServer} from 'effect/http'
import {Rpc, RpcClient, RpcGroup, RpcSchema, RpcSerialization} from 'effect/rpc'

import {Caller, accessOf, publicAccess} from './probe-access.ts'
import type {Identity} from './probe-access.ts'
import {
	MCP_REQUEST_ID,
	checkAnswer,
	fail,
	httpOutcome,
	rpcFailureCodec,
	rpcOutcome,
	toolOutcome,
	toolsListed
} from './probe-answer.ts'
import type {Answer, ProbeError} from './probe-answer.ts'

import {Auth} from '#server/auth.ts'
import {appName} from '#server/package.ts'
import {AuthError, UserId} from '#shared/auth.ts'
import type {RpcAdmin, RpcAuth} from '#shared/auth.ts'
import {Account, MCP_PATH} from '#shared/schema.ts'

// These fixtures need realistic inputs rather than small arbitrary strings, cursor values, or text filters.
const TRACE_ID = '1234567890abcdef1234567890abcdef'
const FIXED_INPUTS: Record<string, unknown> = {
	'gateway connections.add': {url: 'https://example.com/mcp'},
	'gateway list_mcp_connections': {},
	'opm push.register': {bundle: 'xyz.mp281x.opm.dev', kind: 'start', token: '00000000000000000000000000000000'},
	'scope read_trace': {id: TRACE_ID},
	'scope search_traces': {},
	'trips push.register': {
		bundle: 'xyz.mp281x.trips.dev',
		kind: 'alert',
		phone: 'probe',
		token: '00000000000000000000000000000000'
	}
}

type ProbeRpc = {readonly name: string; readonly contract: Rpc.AnyWithProps}

type Route = {readonly method: string; readonly path: string}
type ProbeTool = {readonly name: string; readonly parametersSchema: Schema.Top; readonly successSchema: Schema.Top}

// Only the probe command provides this service; normal servers neither collect inventories nor accept fixture identities.
export class AuthorizationProbe extends Context.Service<
	AuthorizationProbe,
	{
		readonly directory: string
		readonly routes: Ref.Ref<readonly Route[]>
		readonly rpcs: Ref.Ref<readonly ProbeRpc[]>
		readonly tools: Ref.Ref<readonly ProbeTool[]>
	}
>()('@deslop/runtime/server/probe/AuthorizationProbe') {}

export const layerProbeRouter = Layer.effect(
	HttpRouter.HttpRouter,
	Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter
		return Option.match(yield* Effect.serviceOption(AuthorizationProbe), {
			onNone: () => router,
			onSome: probe => {
				function capture(current: HttpRouter.HttpRouter, prefix: string): HttpRouter.HttpRouter {
					return HttpRouter.HttpRouter.of({
						...current,
						add: Effect.fnUntraced(function* (method, path, handler, options) {
							yield* Ref.update(probe.routes, routes => Array.append(routes, {method, path: `${prefix}${path}`}))
							return yield* current.add(method, path, handler, options)
						}),
						addAll: Effect.fnUntraced(function* (routes) {
							yield* Ref.update(probe.routes, saved =>
								Array.appendAll(
									saved,
									Array.map(routes, route => ({method: route.method, path: `${prefix}${route.path}`}))
								)
							)
							return yield* current.addAll(routes)
						}),
						prefixed: path => capture(current.prefixed(path), `${prefix}${path}`)
					})
				}
				return capture(router, '')
			}
		})
	})
)

export function recordRpcContracts<Rpcs extends Rpc.AnyWithProps>(group: RpcGroup.RpcGroup<Rpcs>) {
	return Effect.gen(function* () {
		yield* Option.match(yield* Effect.serviceOption(AuthorizationProbe), {
			onNone: () => Effect.void,
			onSome: active =>
				Ref.update(active.rpcs, saved =>
					Array.appendAll(
						saved,
						// oxlint-disable-next-line @deslop/coding-standards/no-native-method-call -- RpcGroup publishes its definitions as a native ReadonlyMap.
						Array.map(Array.fromIterable(group.requests.entries()), entry => ({contract: entry[1], name: entry[0]}))
					)
				)
		})
	})
}

export function recordToolContracts(contracts: Toolkit.Any) {
	return Effect.gen(function* () {
		yield* Option.match(yield* Effect.serviceOption(AuthorizationProbe), {
			onNone: () => Effect.void,
			onSome: Effect.fnUntraced(function* (active) {
				const tools = yield* Effect.forEach(
					Record.values(contracts.tools),
					tool =>
						Effect.gen(function* () {
							return {
								name: yield* Schema.decodeUnknownEffect(Schema.String)(tool.name),
								parametersSchema: tool.parametersSchema,
								successSchema: tool.successSchema
							}
						}),
					{concurrency: 1}
				)
				yield* Ref.update(active.tools, saved => Array.appendAll(saved, tools))
			})
		})
	})
}

function sample(schema: Schema.Top, name: string) {
	return Effect.mapError(
		Effect.gen(function* () {
			const input = yield* pipe(
				FIXED_INPUTS,
				Record.get(name),
				Option.match({
					onNone: () =>
						Effect.flatMap(
							Arbitrary.sampleEffect(Arbitrary.schema(Schema.toEncoded(schema)), {count: 1, seed: 1, size: 2}),
							values => Effect.fromOption(Array.head(values))
						),
					onSome: Effect.succeed
				})
			)
			return yield* Schema.decodeUnknownEffect(Schema.toEncoded(schema))(input)
		}),
		error =>
			fail(
				`${name}: unsupported fixture: cannot generate a contract-valid input: ${Inspectable.toStringUnknown(error)}`
			)
	)
}

const traceExport = Effect.gen(function* () {
	const now = yield* Clock.currentTimeNanos
	return {
		resourceSpans: [
			{
				resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/scope-server'}}]},
				scopeSpans: [
					{
						spans: [
							{
								endTimeUnixNano: `${now}`,
								name: 'Authorization probe',
								spanId: '1111111111111111',
								startTimeUnixNano: `${now - 1_000_000n}`,
								traceId: TRACE_ID
							}
						]
					}
				]
			}
		]
	}
})

function mcpRequest(origin: string, caller: string, method: string, params: Record<string, unknown>) {
	return pipe(
		HttpClientRequest.post(`${origin}/mcp`),
		HttpClientRequest.setHeaders({
			accept: 'application/json, text/event-stream',
			'mcp-method': method,
			'mcp-name': pipe(
				params['name'],
				Option.liftPredicate(Predicate.isString),
				Option.getOrElse(Function.constant(''))
			),
			'mcp-protocol-version': '2026-07-28',
			'x-probe-caller': caller
		}),
		HttpClientRequest.bodyJson({
			id: MCP_REQUEST_ID,
			jsonrpc: '2.0',
			method,
			params: {
				...params,
				_meta: {
					'io.modelcontextprotocol/clientCapabilities': {},
					'io.modelcontextprotocol/protocolVersion': '2026-07-28'
				}
			}
		}),
		Effect.flatMap(HttpClient.execute),
		Effect.flatMap(response => Effect.map(response.text, text => ({status: response.status, text})))
	)
}

const fixtureAuth = Layer.succeedContext(
	Auth.makeContext(headers => {
		const caller = headers['x-probe-caller']
		if (caller === 'admin' || caller === 'member') {
			return Effect.succeed({
				admin: caller === 'admin',
				id: UserId.make(
					`github:${Boolean.match(caller === 'admin', {onFalse: Function.constant(2), onTrue: Function.constant(1)})}`
				),
				name: caller,
				signOut: false
			})
		}
		return Effect.fail(AuthError.make({message: 'Sign in first'}))
	})
)

// Real routes, handlers and migrations run against fixture identities, isolated configuration and temporary data.
export function probeServer<A, E>(
	start: (auth: Layer.Layer<Auth | RpcAuth | RpcAdmin>) => Layer.Layer<A | HttpServer.HttpServer, E>
) {
	return pipe(
		Effect.gen(function* () {
			const app = yield* appName
			const canonical = 'http://127.0.0.1'
			const probe = AuthorizationProbe.of({
				directory: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({prefix: `${app}-authorization-`}),
				routes: yield* Ref.make<readonly Route[]>([]),
				rpcs: yield* Ref.make<readonly ProbeRpc[]>([]),
				tools: yield* Ref.make<readonly ProbeTool[]>([])
			})
			const context = yield* pipe(
				start(fixtureAuth),
				Layer.provide(Layer.succeed(AuthorizationProbe, probe)),
				Layer.provide(
					Layer.succeed(
						ConfigProvider.ConfigProvider,
						ConfigProvider.fromUnknown({
							APP_URL: canonical,
							AUTH_URL: 'https://auth.probe.invalid',
							GATEWAY_URL: 'http://127.0.0.1:1',
							GITHUB_ADMINS: '1',
							GITHUB_CLIENT_ID: 'probe',
							GITHUB_CLIENT_SECRET: 'probe',
							GITHUB_WEBHOOK_SECRET: 'probe',
							HOME: probe.directory,
							HOST: '127.0.0.1'
						})
					)
				),
				Layer.build
			)
			const origin = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address)
			for (const identity of ['member', 'admin']) {
				const response = yield* pipe(
					HttpClientRequest.get(`${origin}/api/account`),
					HttpClientRequest.setHeader('x-probe-caller', identity),
					HttpClient.execute
				)
				const account = yield* HttpClientResponse.schemaBodyJson(Account)(response)
				if (response.status !== 200 || account.admin !== (identity === 'admin')) {
					return yield* fail(`${app}: fixture ${identity} was not identified correctly`)
				}
			}
			const routes = yield* Ref.get(probe.routes)
			const rpcs = yield* Ref.get(probe.rpcs)
			const tools = yield* Ref.get(probe.tools)
			if (Array.isReadonlyArrayEmpty(rpcs) || Array.isReadonlyArrayEmpty(routes)) {
				return yield* fail(`${app}: no registered routes or RPC contracts`)
			}
			yield* Console.log(
				`${app}: routes [${pipe(
					routes,
					Array.map(route => `${route.method} ${route.path}`),
					Array.join(', ')
				)}]; RPCs [${pipe(
					rpcs,
					Array.map(rpc => rpc.name),
					Array.join(', ')
				)}]; tools [${pipe(
					tools,
					Array.map(tool => tool.name),
					Array.join(', ')
				)}]`
			)
			if (Array.some(routes, route => route.path === '/mcp')) {
				const listed = yield* toolsListed(mcpRequest(origin, 'admin', 'tools/list', {}))
				if (
					!Schema.toEquivalence(Schema.Array(Schema.String))(
						pipe(
							listed.tools,
							Array.map(tool => tool.name),
							Array.sort(String.Order)
						),
						pipe(
							tools,
							Array.map(tool => tool.name),
							Array.sort(String.Order)
						)
					)
				) {
					return yield* fail(`${app}: tools/list does not match tool contracts`)
				}
			}
			// Every exception names a surface this app registers, so the inventory changes with its routes.
			const registered = [
				...Array.map(routes, route => `http ${route.method} ${route.path}`),
				...Array.map(rpcs, rpc => `rpc ${rpc.name}`),
				...Array.map(tools, tool => `tool ${tool.name}`)
			]
			yield* pipe(
				publicAccess,
				Array.findFirst(entry => entry.app === app && !Array.contains(registered, entry.surface)),
				Option.match({
					onNone: () => Effect.void,
					onSome: entry => fail(`${app}: publicAccess names ${entry.surface}, which this app does not register`)
				})
			)
			function verify<R>(surface: string, identity: Identity, answer: Effect.Effect<Answer, ProbeError, R>) {
				return checkAnswer(`${app} ${identity} ${surface}`, accessOf(app, surface, identity), answer)
			}
			function rpcAnswer(rpc: ProbeRpc, identity: Identity) {
				return verify(
					`rpc ${rpc.name}`,
					identity,
					pipe(
						Effect.gen(function* () {
							const input = yield* sample(rpc.contract.payloadSchema, `${app} ${rpc.name}`)
							const options = {headers: {'x-probe-caller': identity}}
							const encoded = {
								error: rpcFailureCodec(Rpc.exitSchema(rpc.contract).error),
								payload: Schema.toEncoded(rpc.contract.payloadSchema)
							}

							return yield* Effect.provideContext(
								Effect.gen(function* () {
									if (RpcSchema.isStreamSchema(rpc.contract.successSchema)) {
										const client = yield* RpcClient.make(
											RpcGroup.make(
												Rpc.make(rpc.name, {
													...encoded,
													stream: true,
													success: Schema.toEncoded(rpc.contract.successSchema.success)
												})
											),
											{flatten: true}
										)
										return yield* Effect.flatMap(Stream.runHead(client(rpc.name, input, options)), Effect.fromOption)
									}
									const client = yield* RpcClient.make(
										RpcGroup.make(
											Rpc.make(rpc.name, {...encoded, success: Schema.toEncoded(rpc.contract.successSchema)})
										),
										{flatten: true}
									)
									return yield* client(rpc.name, input, options)
								}),
								yield* Layer.build(
									pipe(
										RpcClient.layerProtocolSocket(),
										Layer.provide(NodeSocket.layerWebSocket(`${String.replace('http:', 'ws:')(origin)}/api/rpc`)),
										Layer.provide(RpcSerialization.layerSchemaBinary())
									)
								)
							)
						}),
						Effect.scoped,
						rpcOutcome
					)
				)
			}
			for (const caller of Caller.literals) {
				yield* Effect.forEach(
					routes,
					route =>
						Effect.gen(function* () {
							const path = pipe(
								route.path,
								String.replaceAll(':index', '0'),
								String.replaceAll(/:[a-zA-Z]+/gu, 'probe'),
								String.replaceAll('*', 'probe')
							)
							const methods = Boolean.match(route.method === '*', {
								onFalse: () => Array.filter(Array.fromIterable(HttpMethod.all), method => method === route.method),
								onTrue: () => Array.fromIterable(HttpMethod.all)
							})
							if (Array.isReadonlyArrayEmpty(methods)) return yield* fail(`Unprobed HTTP method ${route.method}`)
							for (const method of methods) {
								// A request comes from the app's own page, so a refusal is authorization's, not the cross-site guard's; MCP refuses pages and answers agents, which send no Origin.
								const request = pipe(
									HttpClientRequest.make(method)(`${origin}${path}`, {
										headers: {
											'x-probe-caller': caller,
											...Boolean.match(route.path === MCP_PATH, {
												onFalse: () => ({origin: canonical, 'sec-fetch-site': 'same-origin'}),
												onTrue: () => ({})
											})
										},
										urlParams: {code: 'probe', id: 'probe', state: 'probe'}
									}),
									fixture =>
										Boolean.match(app === 'scope' && method === 'POST' && route.path === '/v1/traces', {
											onFalse: () => HttpClientRequest.bodyJson(fixture, {}),
											onTrue: () => Effect.flatMap(traceExport, body => HttpClientRequest.bodyJson(fixture, body))
										}),
									Effect.flatMap(HttpClient.execute),
									Effect.flatMap(response =>
										Effect.map(response.text, text => ({
											location: Option.fromUndefinedOr(response.headers['location']),
											status: response.status,
											text
										}))
									)
								)
								yield* verify(
									`http ${route.method} ${route.path}`,
									caller,
									httpOutcome(canonical, app, method, route.path, request)
								)
							}
						}),
					{concurrency: 1, discard: true}
				)
				yield* Effect.forEach(rpcs, rpc => rpcAnswer(rpc, caller), {concurrency: 1, discard: true})
				yield* Effect.forEach(
					tools,
					tool =>
						verify(
							`tool ${tool.name}`,
							caller,
							toolOutcome(
								tool.name,
								tool.successSchema,
								Effect.flatMap(sample(tool.parametersSchema, `${app} ${tool.name}`), input =>
									mcpRequest(origin, caller, 'tools/call', {arguments: input, name: tool.name})
								)
							)
						),
					{concurrency: 1, discard: true}
				)
				yield* Console.log(
					`PASS ${app} ${caller}: ${routes.length} routes, ${rpcs.length} RPCs and ${tools.length} tools registered; all checked answers matched scratch authorization`
				)
			}
			// Admin sentinels run only scratch-safe operations; other admin surfaces are checked by refusing members.
			const sentinels = Array.filter(rpcs, rpc => Option.isSome(accessOf(app, `rpc ${rpc.name}`, 'admin')))
			yield* Effect.forEach(sentinels, rpc => rpcAnswer(rpc, 'admin'), {concurrency: 1, discard: true})
			if (Array.isReadonlyArrayNonEmpty(sentinels)) {
				yield* Console.log(
					`PASS ${app} admin: ${pipe(
						sentinels,
						Array.map(rpc => rpc.name),
						Array.join(', ')
					)} admitted`
				)
			}
		}),
		Effect.scoped,
		// oxlint-disable-next-line effecttsgo/strict-effect-provide -- This CLI entry point owns the probe's HTTP client and its complete lifetime.
		Effect.provide(NodeHttpClient.layerNodeHttp)
	)
}
