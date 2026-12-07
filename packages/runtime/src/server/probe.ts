import {NodeHttpClient} from '@effect/platform-node'

import {Array, Console, Context, ConfigProvider, Effect, FileSystem, Layer, Option, Ref, Schema, pipe} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse, HttpMethod, HttpServer} from 'effect/http'

import {Caller, accessOf, publicAccess} from './probe-access.ts'
import type {Identity} from './probe-access.ts'
import {checkAnswer, fail, httpOutcome, toolOutcome, toolsListed} from './probe-answer.ts'
import type {Answer, ProbeError} from './probe-answer.ts'
import {AuthorizationProbe} from './probe-capture.ts'
import type {ProbeRpc, ProbeTool, Route} from './probe-capture.ts'
import {fixtureAuth, mcpRequest, names, sample} from './probe-fixtures.ts'
import {httpRequest, rpcRequest} from './probe-requests.ts'

import type {Auth} from '#server/auth.ts'
import {appName} from '#server/package.ts'
import type {RpcAdmin, RpcAuth} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

const CANONICAL = 'http://127.0.0.1'

export type Start<A, E> = (auth: Layer.Layer<Auth | RpcAuth | RpcAdmin>) => Layer.Layer<A | HttpServer.HttpServer, E>

const startFixture = Effect.fnUntraced(function* <A, E>(app: string, start: Start<A, E>) {
	const probe = AuthorizationProbe.of({
		directory: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({prefix: `${app}-authorization-`}),
		routes: yield* Ref.make<readonly Route[]>([]),
		rpcs: yield* Ref.make<readonly ProbeRpc[]>([]),
		tools: yield* Ref.make<readonly ProbeTool[]>([])
	})
	const context = yield* start(fixtureAuth).pipe(
		Layer.provide(Layer.succeed(AuthorizationProbe, probe)),
		Layer.provide(
			Layer.succeed(
				ConfigProvider.ConfigProvider,
				ConfigProvider.fromUnknown({
					APP_URL: CANONICAL,
					AUTH_URL: 'https://auth.probe.invalid',
					GATEWAY_URL: 'http://127.0.0.1:1',
					GITHUB_ADMINS: '1',
					GITHUB_CLIENT_ID: 'probe',
					GITHUB_CLIENT_SECRET: 'probe',
					HOME: probe.directory,
					HOST: '127.0.0.1'
				})
			)
		),
		Layer.build
	)
	return {origin: HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address), probe}
})

const identifyFixtures = Effect.fnUntraced(function* (app: string, origin: string) {
	yield* Effect.forEach(
		['member', 'admin'],
		Effect.fnUntraced(function* (identity) {
			const response = yield* pipe(
				HttpClientRequest.get(`${origin}/api/account`),
				HttpClientRequest.setHeader('x-probe-caller', identity),
				HttpClient.execute
			)
			const account = yield* HttpClientResponse.schemaBodyJson(Account)(response)
			if (response.status !== 200 || account.admin !== (identity === 'admin')) {
				return yield* fail(`${app}: fixture ${identity} was not identified correctly`)
			}
		}),
		{concurrency: 1, discard: true}
	)
})

const checkRegistered = Effect.fnUntraced(function* (
	app: string,
	origin: string,
	surfaces: {
		readonly routes: readonly Route[]
		readonly rpcs: readonly ProbeRpc[]
		readonly tools: readonly ProbeTool[]
	}
) {
	if (Array.some(surfaces.routes, route => route.path === '/mcp')) {
		yield* Effect.flatMap(toolsListed(mcpRequest(origin, 'admin', 'tools/list', {})), listed => {
			if (Schema.toEquivalence(Schema.Array(Schema.String))(names(listed.tools), names(surfaces.tools))) {
				return Effect.void
			}
			return fail(`${app}: tools/list does not match tool contracts`)
		})
	}
	// Every exception names a surface this app registers, so the inventory changes with its routes.
	const registered = [
		...Array.map(surfaces.routes, route => `http ${route.method} ${route.path}`),
		...Array.map(surfaces.rpcs, rpc => `rpc ${rpc.name}`),
		...Array.map(surfaces.tools, tool => `tool ${tool.name}`)
	]
	yield* pipe(
		publicAccess,
		Array.findFirst(entry => entry.app === app && !Array.contains(registered, entry.surface)),
		Option.match({
			onNone: () => Effect.void,
			onSome: entry => fail(`${app}: publicAccess names ${entry.surface}, which this app does not register`)
		})
	)
})

function verify<R>(app: string, surface: string, identity: Identity, answer: Effect.Effect<Answer, ProbeError, R>) {
	return checkAnswer(`${app} ${identity} ${surface}`, accessOf(app, surface, identity), answer)
}

const probeRoute = Effect.fnUntraced(function* (app: string, origin: string, caller: Identity, route: Route) {
	const methods =
		route.method === '*'
			? Array.fromIterable(HttpMethod.all)
			: Array.filter(Array.fromIterable(HttpMethod.all), method => method === route.method)
	if (Array.isReadonlyArrayEmpty(methods)) return yield* fail(`Unprobed HTTP method ${route.method}`)
	for (const method of methods) {
		yield* verify(
			app,
			`http ${route.method} ${route.path}`,
			caller,
			httpOutcome(
				CANONICAL,
				app,
				method,
				route.path,
				httpRequest(app, {canonical: CANONICAL, origin}, caller, method, route)
			)
		)
	}
})

const probeCaller = Effect.fnUntraced(function* (
	app: string,
	origin: string,
	caller: Identity,
	surfaces: {
		readonly routes: readonly Route[]
		readonly rpcs: readonly ProbeRpc[]
		readonly tools: readonly ProbeTool[]
	}
) {
	for (const route of surfaces.routes) yield* probeRoute(app, origin, caller, route)
	yield* Effect.forEach(
		surfaces.rpcs,
		rpc => verify(app, `rpc ${rpc.name}`, caller, rpcRequest(app, origin, rpc, caller)),
		{concurrency: 1, discard: true}
	)
	yield* Effect.forEach(
		surfaces.tools,
		tool =>
			verify(
				app,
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
		`PASS ${app} ${caller}: ${surfaces.routes.length} routes, ${surfaces.rpcs.length} RPCs and ${surfaces.tools.length} tools registered; all checked answers matched scratch authorization`
	)
})

// Admin sentinels run only scratch-safe operations; other admin surfaces are checked by refusing members.
const probeSentinels = Effect.fnUntraced(function* (app: string, origin: string, rpcs: readonly ProbeRpc[]) {
	const sentinels = Array.filter(rpcs, rpc => Option.isSome(accessOf(app, `rpc ${rpc.name}`, 'admin')))
	yield* Effect.forEach(
		sentinels,
		rpc => verify(app, `rpc ${rpc.name}`, 'admin', rpcRequest(app, origin, rpc, 'admin')),
		{concurrency: 1, discard: true}
	)
	if (Array.isReadonlyArrayNonEmpty(sentinels)) {
		yield* Console.log(
			`PASS ${app} admin: ${pipe(
				sentinels,
				Array.map(rpc => rpc.name),
				Array.join(', ')
			)} admitted`
		)
	}
})

// Real routes, handlers and migrations run against fixture identities, isolated configuration and temporary data.
export const probeServer = Effect.fn('Probe.probeServer')(
	function* <A, E>(start: Start<A, E>) {
		const app = yield* appName
		const fixture = yield* startFixture(app, start)
		yield* identifyFixtures(app, fixture.origin)
		const surfaces = {
			routes: yield* Ref.get(fixture.probe.routes),
			rpcs: yield* Ref.get(fixture.probe.rpcs),
			tools: yield* Ref.get(fixture.probe.tools)
		}
		if (Array.isReadonlyArrayEmpty(surfaces.rpcs) || Array.isReadonlyArrayEmpty(surfaces.routes)) {
			return yield* fail(`${app}: no registered routes or RPC contracts`)
		}
		yield* Console.log(
			`${app}: routes [${pipe(
				surfaces.routes,
				Array.map(route => `${route.method} ${route.path}`),
				Array.join(', ')
			)}]; RPCs [${pipe(
				surfaces.rpcs,
				Array.map(rpc => rpc.name),
				Array.join(', ')
			)}]; tools [${pipe(
				surfaces.tools,
				Array.map(tool => tool.name),
				Array.join(', ')
			)}]`
		)
		yield* checkRegistered(app, fixture.origin, surfaces)
		for (const caller of Caller.literals) yield* probeCaller(app, fixture.origin, caller, surfaces)
		yield* probeSentinels(app, fixture.origin, surfaces.rpcs)
	},
	Effect.provideServiceEffect(
		HttpClient.HttpClient,
		Effect.provideServiceEffect(NodeHttpClient.makeNodeHttp, NodeHttpClient.HttpAgent, NodeHttpClient.makeAgent())
	),
	Effect.scoped
)
