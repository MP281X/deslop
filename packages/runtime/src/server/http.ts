// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer takes Node's own server constructor.
import {createServer} from 'node:http'

import {NodeHttpServer} from '@effect/platform-node'

import {Array, ByteSize, Config, Context, Effect, Layer, Option, Predicate, Ref, String, pipe} from 'effect'
import type {Scope} from 'effect'

import {HttpClient, HttpIncomingMessage, HttpMiddleware, HttpServerRequest, HttpServerResponse} from 'effect/http'
import type {HttpRouter} from 'effect/http'
import {RpcSerialization} from 'effect/rpc'

import {accountRoutes} from '#server/account.ts'
import {clientAddress, orAdmin, route} from '#server/auth.ts'
import type {AccessRoute} from '#server/auth.ts'
import {iphoneUpdateRoutes} from '#server/iphone-update.ts'
import {asMachine} from '#server/machine.ts'
import {Origins} from '#server/origins.ts'
import {packageMetadata} from '#server/package.ts'
import {layerStartup} from '#server/rounds.ts'
import {AppRouter, OTLP_PATHS, isUnrecorded, pathOf} from '#server/router.ts'
import {OpenTo, layerWithoutCallers} from '#server/strangers.ts'
import {layerOtlp} from '#shared/otlp.ts'
import {RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'
import {layerAnswers} from '#shared/spans.ts'

const LOOPBACK = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\])$/iu

// An app serves only through `layerHttp`, `layerRpc` and `layerMcp`, each of which names who may call.
export function layerHttp<const Routes extends readonly AccessRoute<unknown, unknown>[], EX = never, RX = never>(
	routes: Routes | Effect.Effect<Routes, EX, RX>
): Layer.Layer<
	never,
	EX,
	| AppRouter
	| Exclude<RX, Scope.Scope>
	| HttpRouter.Request.From<'Requires', Exclude<HttpRouter.Route.Context<Routes[number]>, HttpRouter.Provided>>
	| HttpRouter.Request.From<'Error', HttpRouter.Route.Error<Routes[number]>>
> {
	return Layer.effectDiscard(
		Effect.gen(function* () {
			const registered = yield* Effect.isEffect(routes) ? routes : Effect.succeed(routes)
			yield* (yield* AppRouter).router.addAll(Array.map(registered, orAdmin))
		})
	)
}

// What an app gets ready once someone who may use it opens it: a page asks for its account several round trips before its socket first asks for anything.
export function layerOpened<E, R>(ready: Effect.Effect<Effect.Effect<void>, E, R>) {
	return Layer.effectDiscard(
		Effect.gen(function* () {
			yield* Ref.set((yield* AppRouter).opened, yield* ready)
		})
	)
}

// One cross-site check per app: a foreign Origin is refused except for OTLP, and without an issuer only loopback, IP and canonical hosts are served.
const crossSiteGuard = HttpMiddleware.make(app =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest
		const host = request.headers['host'] ?? ''
		const origin = request.headers['origin']
		const origins = yield* Origins
		if (Option.isNone(origins.domain)) {
			const canonical = origins.app.hostname
			if (
				!Option.exists(
					Option.liftThrowable(() => new URL(`http://${host}`))(),
					url => url.hostname === canonical || Option.isSome(String.match(url.hostname, LOOPBACK))
				)
			) {
				return HttpServerResponse.empty({status: 403})
			}
		}

		if (
			Predicate.isNotUndefined(origin) &&
			!Option.contains(Option.liftThrowable(() => new URL(origin).host)(), host) &&
			request.headers['sec-fetch-site'] !== 'same-origin' &&
			!Array.contains(OTLP_PATHS, pathOf(request))
		) {
			return HttpServerResponse.empty({status: 403})
		}
		return yield* app
	})
)

export const serverMiddleware = HttpMiddleware.make(app => app.pipe(crossSiteGuard, clientAddress))

// Binary RPC frames for every client; public endpoints such as client registration read their body before any sign-in, and streamed uploads keep their own limit.
export const layerServerProtocol = Layer.mergeAll(
	RpcSerialization.layerSchemaBinary(),
	Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.mebibytes(10)),
	Layer.effect(
		HttpMiddleware.TracerDisabledWhen,
		Effect.map(HttpMiddleware.TracerDisabledWhen, previous => request => previous(request) || isUnrecorded(request))
	)
)

// With a domain, traces and logs go to Scope under the package name its web and iOS clients also use. Scope itself sends no logs.
export function layerTelemetry(options: {readonly receiver: boolean}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const metadata = yield* packageMetadata
			const domain = (yield* Origins).domain
			if (Option.isNone(domain)) return Layer.empty
			// Scope knows this machine's apps by their key, and asks nobody about them.
			const exported = Layer.provide(
				layerOtlp(`${metadata.name}-server`, domain.value.traces.origin, {
					runtime: 'server',
					tracesOnly: options.receiver,
					version: metadata.version
				}),
				Layer.effect(
					HttpClient.HttpClient,
					Effect.gen(function* () {
						return (yield* asMachine)(
							Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
						)
					})
				)
			)
			return pipe(
				layerAnswers,
				Layer.provideMerge(layerStartup),
				Layer.provideMerge((yield* OpenTo) === 'admin' ? exported : Layer.provideMerge(layerWithoutCallers, exported))
			)
		})
	)
}

export const layerRoutes = layerHttp(
	Effect.gen(function* () {
		const origins = yield* Origins
		const issuer = Option.map(origins.domain, domain => domain.gateway.origin)
		const traces = Option.map(origins.domain, domain => domain.traces.origin)
		const metadata = yield* Effect.cached(packageMetadata)
		return [
			...(yield* iphoneUpdateRoutes(origins.app.origin)),
			...(yield* accountRoutes),
			route.guest(
				'GET',
				RUNTIME_PATH,
				Effect.gen(function* () {
					const release = yield* metadata
					return yield* HttpServerResponse.schemaJson(RuntimeConfig)(
						RuntimeConfig.make({
							gateway: issuer,
							hostname: Option.map(origins.domain, () => origins.app.hostname),
							name: String.replace(release.name, '@deslop/', ''),
							traces,
							version: release.version
						})
					)
				})
			)
		]
	})
)

// `ws` would buffer a 100 MiB message before any RPC schema reads it; an app whose payloads are larger raises the bound.
export function layerNodeHttpServer(frames: ByteSize.ByteSize) {
	return NodeHttpServer.layerConfig(createServer, {
		gracefulShutdownTimeout: Config.succeed('1500 millis'),
		host: Config.succeed('127.0.0.1'),
		port: Config.Port('PORT'),
		websocket: Config.succeed({
			maxPayload: ByteSize.toNumberUnsafe(frames),
			// A whole list shrinks to a third; an answer under a kilobyte leaves as it is.
			perMessageDeflate: {clientNoContextTakeover: true, serverNoContextTakeover: true, threshold: 1024}
		})
	})
}
