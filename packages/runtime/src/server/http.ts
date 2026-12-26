// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer takes Node's own server constructor.
import {createServer} from 'node:http'

import {NodeHttpServer} from '@effect/platform-node'

import {
	Array,
	ByteSize,
	Config,
	Context,
	Effect,
	FileSystem,
	Layer,
	Option,
	Path,
	Predicate,
	Record,
	Ref,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {Scope} from 'effect'

import {
	Cookies,
	Headers,
	HttpIncomingMessage,
	HttpClientRequest,
	FetchHttpClient,
	HttpClient,
	HttpMiddleware,
	HttpPlatform,
	HttpRouter,
	HttpServerRequest,
	HttpServerRespondable,
	HttpServerResponse,
	HttpStaticServer,
	HttpTraceContext
} from 'effect/http'
import type {HttpServerError} from 'effect/http'
import {RpcSerialization, RpcServer} from 'effect/rpc'
import type {Rpc, RpcGroup, RpcMessage} from 'effect/rpc'

import {Auth, clientAddress, route} from '#server/auth.ts'
import type {AccessRoute} from '#server/auth.ts'
import {iphoneUpdateRoutes} from '#server/iphone-update.ts'
import {Origins} from '#server/origins.ts'
import {packageMetadata} from '#server/package.ts'
import {layerRounds} from '#server/rounds.ts'
import {AppRouter, OTLP_PATHS, isUnrecorded, pathOf} from '#server/router.ts'
import {Strangers, layerWithoutCallers} from '#server/strangers.ts'
import {
	FRAME_HEADERS,
	SESSION_COOKIE,
	SIGNED_IN_COOKIE,
	SIGNED_OUT_COOKIE,
	failureOptions,
	isDenied,
	isSignOutConfirmed,
	signedCookie,
	upgradeOnlyHeaders
} from '#shared/auth.ts'
import type {AuthError, RpcMember, RpcPublic} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {layerOtlp} from '#shared/otlp.ts'
import {RpcStream, layerRpcStream} from '#shared/rpc.ts'
import type {Unsafe} from '#shared/rpc.ts'
import {
	ACCOUNT_PATH,
	Account,
	MANIFEST_PATH,
	RPC_PATH,
	RUNTIME_PATH,
	RuntimeConfig,
	SIGN_OUT_PATH
} from '#shared/schema.ts'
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
			yield* (yield* AppRouter).router.addAll(registered)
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

// With a domain, traces and logs go to Scope under the package name its web and iOS clients also use. Scope itself sends only its own slow and failed work.
export function layerTelemetry(options: {readonly receiver: boolean}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const metadata = yield* packageMetadata
			const domain = (yield* Origins).domain
			if (Option.isNone(domain)) return Layer.empty
			const exported = layerOtlp(`${metadata.name}-server`, domain.value.traces.origin, {
				runtime: 'server',
				tracesOnly: options.receiver,
				version: metadata.version
			})
			return pipe(
				layerAnswers,
				Layer.provideMerge(layerRounds({everything: options.receiver})),
				Layer.provideMerge((yield* Strangers) ? Layer.provideMerge(layerWithoutCallers, exported) : exported)
			)
		})
	)
}

// A sign-out from this app's page, relayed to Gateway, whose cookie every app on its domain reads.
export const signOutAtGateway = Effect.fn('Http.signOutAtGateway')(function* (gateway: string, app: string) {
	const request = yield* HttpServerRequest.HttpServerRequest
	if (request.headers['origin'] !== app) {
		return HttpServerResponse.text('Invalid sign-out origin; no changes committed', {status: 403})
	}
	// Keep app-local cookies on this host. Gateway needs only its shared session.
	const session = request.cookies[SESSION_COOKIE]
	const cookie = Predicate.isUndefined(session)
		? ''
		: Cookies.toCookieHeader(Cookies.setUnsafe(Cookies.empty, SESSION_COOKIE, session))
	const target = new URL('/sign-out', gateway)
	target.search = new URLSearchParams({next: new URL(request.url, app).searchParams.get('next') ?? app}).toString()
	const result = yield* fetchDecoded(
		HttpClientRequest.post(target.href, {headers: {cookie, origin: new URL(gateway).origin}}),
		response => Effect.succeed({confirmed: isSignOutConfirmed(response.status), cookies: response.cookies}),
		'10 seconds'
	).pipe(Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}), Effect.result)
	if (Result.isFailure(result)) {
		yield* Effect.logWarning('Gateway did not confirm sign-out')
		return HttpServerResponse.text('Gateway sign-out was not confirmed; the shared session may remain', {status: 503})
	}
	if (!result.success.confirmed) return HttpServerResponse.empty({status: 503})
	// Fetch masks redirects, including their status. The proxy has seen Gateway's answer and can attest to it.
	// What the browser kept of the app, such as pictures it need not ask for again, goes with the session.
	return HttpServerResponse.mergeCookies(
		HttpServerResponse.empty({headers: {'cache-control': 'no-store', 'clear-site-data': '"cache"'}, status: 204}),
		result.success.cookies
	)
})

// The caller's account or why there is none, and with it whether the browser's pages may show offline what they saved: for as long again while its session stands, and no longer once Gateway doesn't know it. What a sign-out said is said again, as Safari forgets after a week what a page wrote, except on a device let in without a session, where nobody is signed in or out.
export const accountAnswer = Effect.fn('Http.accountAnswer')(function* (
	answer: Result.Result<Account, AuthError>,
	cookies: Record.ReadonlyRecord<string, string>,
	origins: Origins['Service']
) {
	const base = yield* Result.match(answer, {
		onFailure: error => pipe(failureOptions(error), HttpServerResponse.empty, Effect.succeed),
		onSuccess: account => HttpServerResponse.schemaJson(Account)(account, {headers: {'cache-control': 'no-store'}})
	})
	if (Option.isNone(origins.domain) || (Result.isFailure(answer) && !isDenied(answer.failure))) return base
	const options = signedCookie(origins.app.origin)
	if (Result.isSuccess(answer) && answer.success.signOut) {
		const name = Record.has(cookies, SIGNED_OUT_COOKIE) ? SIGNED_OUT_COOKIE : SIGNED_IN_COOKIE
		return HttpServerResponse.setCookieUnsafe(base, name, '1', options)
	}
	return pipe(
		Result.isSuccess(answer) ? [SIGNED_IN_COOKIE, SIGNED_OUT_COOKIE] : [SIGNED_IN_COOKIE],
		Array.filter(name => Record.has(cookies, name)),
		Array.reduce(base, (response, name) => HttpServerResponse.expireCookieUnsafe(response, name, options))
	)
})

export const layerRoutes = layerHttp(
	Effect.gen(function* () {
		const auth = yield* Auth
		const opened = (yield* AppRouter).opened
		const origins = yield* Origins
		const issuer = Option.map(origins.domain, domain => domain.gateway.origin)
		const traces = Option.map(origins.domain, domain => domain.traces.origin)
		const metadata = yield* Effect.cached(packageMetadata)
		const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
		return [
			...(yield* iphoneUpdateRoutes(origins.app.origin)),
			// Sign-in and sign-out happen at Gateway, whose cookie every app on its domain reads.
			...Array.flatMap(Option.toArray(issuer), origin => [
				route.public(
					'GET',
					'/auth/sign-in',
					Effect.map(HttpServerRequest.HttpServerRequest, request =>
						HttpServerResponse.redirect(
							`${new URL('/sign-in', origin).href}?${new URLSearchParams({
								next: new URL(request.url, 'http://local').searchParams.get('next') ?? origins.app.origin
							})}`
						)
					)
				),
				route.public(
					'POST',
					SIGN_OUT_PATH,
					Effect.provideService(signOutAtGateway(origin, origins.app.origin), HttpClient.HttpClient, client)
				)
			]),
			route.public(
				'GET',
				RUNTIME_PATH,
				Effect.gen(function* () {
					const release = yield* metadata
					return yield* HttpServerResponse.schemaJson(RuntimeConfig)(
						RuntimeConfig.make({
							gateway: issuer,
							name: String.replace(release.name, '@deslop/', ''),
							traces,
							version: release.version
						})
					)
				})
			),
			// Answers every caller with their account or why there is none.
			route.public(
				'GET',
				ACCOUNT_PATH,
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					const account = yield* Effect.result(auth.recheck(request.headers))
					if (Result.isSuccess(account)) yield* opened.pipe(Ref.get, Effect.flatten, Effect.forkDetach)
					return yield* accountAnswer(account, request.cookies, origins)
				})
			)
		]
	})
)

export function layerIcon(icon: string) {
	const response = Effect.succeed(
		HttpServerResponse.text(icon, {contentType: 'image/svg+xml', headers: {'cache-control': 'public, max-age=86400'}})
	)
	return layerHttp([route.public('GET', '/icon', response), route.public('GET', '/favicon.ico', response)])
}

// Tailscale Serve and a direct visit send what the app sends, so its files leave compressed, and Caddy passes them on as they are. Only the files: an answer or a live stream is never held back to be compressed. Every answer about a file, a 304 included, says it varies and carries a weak tag, because one file has several encodings. And no other site may frame one, since a device on the tailnet needs no cookie and could be made to press what it shows; the app itself may, as Safari holds a ticket's PDF to its page's own rule.
const compressedFiles = HttpRouter.middleware(
	Effect.map(
		HttpPlatform.HttpPlatform,
		platform => app =>
			Effect.map(app, response =>
				HttpServerResponse.setHeaders(response, {
					...pipe(
						response.headers,
						Headers.get('etag'),
						Option.match({onNone: () => ({}), onSome: tag => ({etag: String.startsWith(tag, 'W/') ? tag : `W/${tag}`})})
					),
					'content-security-policy': "frame-ancestors 'self'",
					vary: 'Accept-Encoding'
				})
			).pipe(HttpMiddleware.compression(), Effect.provideService(HttpPlatform.HttpPlatform, platform))
	)
).layer

// Whether an address asks for a page other than the home, which answers in its place. Read as typed: as a URL, `//` is none.
export function isStray(url: string) {
	return Option.isNone(String.match(url, /^\/+(?:index\.html)?(?:\?|$)/u))
}

// Where strangers come, such an address says that nothing is there, so no search engine lists it; people still land on the page.
const strayAddresses = HttpRouter.middleware(
	Effect.map(
		Strangers,
		strangers => app =>
			Effect.zipWith(HttpServerRequest.HttpServerRequest, app, (request, response) =>
				strangers &&
				response.status === 200 &&
				String.startsWith(response.headers['content-type'] ?? '', 'text/html') &&
				isStray(request.url)
					? HttpServerResponse.setStatus(response, 404)
					: response
			)
	)
).layer

// The disk refuses a name too long for any file, and one inside a file: nothing is there. Any other trouble is the app's own failure.
export function fileAnswer<R>(
	file: Effect.Effect<HttpServerResponse.HttpServerResponse, HttpServerError.HttpServerError, R>
) {
	return Effect.catchTag(file, 'HttpServerError', error =>
		Schema.is(
			Schema.Struct({
				cause: Schema.Struct({cause: Schema.Struct({code: Schema.Literals(['ENAMETOOLONG', 'ENOTDIR'])})})
			})
		)(error)
			? Effect.succeed(HttpServerResponse.empty({status: 404}))
			: HttpServerRespondable.toResponse(error)
	)
}

export const layerWeb = Layer.unwrap(
	Effect.gen(function* () {
		const path = yield* Path.Path
		const client = path.join(import.meta.dirname, 'client')
		if (!(yield* (yield* FileSystem.FileSystem).exists(path.join(client, 'index.html')))) {
			return Layer.empty
		}
		const metadata = yield* packageMetadata
		const cacheControl = 'public, max-age=31536000, immutable'
		const site = yield* HttpStaticServer.make({cacheControl: 'no-cache', index: 'index.html', root: client, spa: true})
		const whole = yield* HttpStaticServer.make({cacheControl, index: undefined, root: client})
		const packed = yield* HttpStaticServer.make({
			cacheControl,
			index: undefined,
			root: path.join(import.meta.dirname, 'packed')
		})
		// The build packed what shrinks: a font or a picture is only there whole. A part of a file is one of the whole.
		const assets = Effect.flatMap(HttpServerRequest.HttpServerRequest, request =>
			Option.isSome(String.match(request.headers['accept-encoding'] ?? '', /\bbr\b(?!\s*;\s*q=0)/iu)) &&
			Predicate.isUndefined(request.headers['range'])
				? packed.pipe(
						Effect.map(response =>
							response.status === 200 ? HttpServerResponse.setHeader(response, 'content-encoding', 'br') : response
						),
						Effect.catchReason('HttpServerError', 'RouteNotFound', () => whole)
					)
				: whole
		)
		const color = Option.flatMap(metadata.config.web, Struct.get('color'))
		return Layer.mergeAll(
			layerHttp([
				route.public(
					'GET',
					MANIFEST_PATH,
					Effect.succeed(
						HttpServerResponse.jsonUnsafe(
							{
								...(Option.isSome(color) && {background_color: color.value, theme_color: color.value}),
								display: 'standalone',
								// Only the tiled raster: an installed icon must be opaque, and /icon is transparent.
								icons: [{purpose: 'any', src: '/apple-touch-icon.png', type: 'image/png'}],
								id: '/',
								name: metadata.config.title,
								scope: '/',
								short_name: metadata.config.title,
								start_url: '/'
							},
							{contentType: 'application/manifest+json', headers: {'cache-control': 'no-cache'}}
						)
					)
				)
			]),
			Layer.provide(
				Layer.mergeAll(
					HttpRouter.add('GET', '/assets/*', fileAnswer(assets)),
					HttpRouter.add('GET', '/*', fileAnswer(site))
				),
				Layer.mergeAll(compressedFiles, strayAddresses)
			)
		)
	})
)

// Whatever a caller says its trace is reaches every span under it, so only real ids count: any other could make an export too large for Scope to take.
export function namesTrace(message: Partial<RpcMessage.RequestEncoded>) {
	return Option.isSome(
		HttpTraceContext.w3c(Headers.fromInput({traceparent: `00-${message.traceId}-${message.spanId}-01`}))
	)
}

// The socket is open to anyone: each RPC's own access word decides who may call it.
const layerRpcProtocol = Layer.effect(
	RpcServer.Protocol,
	Effect.gen(function* () {
		const websocket = yield* RpcServer.makeProtocolWithHttpEffectWebsocket
		yield* (yield* AppRouter).router.add(
			'GET',
			RPC_PATH,
			Effect.updateService(websocket.httpEffect, HttpServerRequest.HttpServerRequest, request =>
				request.modify({headers: pipe(request.headers, Headers.remove(FRAME_HEADERS), Headers.set(FRAME_HEADERS, ''))})
			)
		)
		return RpcServer.Protocol.of({
			...websocket.protocol,
			run: Effect.fnUntraced(function* (receive) {
				return yield* websocket.protocol.run((clientId, message) => {
					if (!Predicate.isTagged(message, 'Request')) return receive(clientId, message)
					return receive(clientId, {
						...(namesTrace(message) ? message : Struct.omit(message, ['spanId', 'traceId'])),
						headers: upgradeOnlyHeaders(message.headers)
					})
				})
			})
		})
	})
)

// The RPCs of a group that carry neither RpcPublic nor RpcMember.
export type Undeclared<R> =
	R extends Rpc.Rpc<infer Tag, infer _Payload, infer _Success, infer _Error, infer Middleware, infer _Requires>
		? [Extract<Middleware, typeof RpcPublic | typeof RpcMember>] extends [never]
			? Tag
			: never
		: never

export function layerRpc<Rpcs extends Rpc.Any, E, R>(options: {
	disableTracing?: boolean
	group: RpcGroup.RpcGroup<Rpcs> &
		([Undeclared<Rpcs>] extends [never] ? unknown : {readonly 'declare RpcPublic or RpcMember on': Undeclared<Rpcs>}) &
		([Unsafe<Rpcs>] extends [never]
			? unknown
			: {readonly 'read the caller from CurrentUser and brand each id instead of a payload field in': Unsafe<Rpcs>})
	handlers: Layer.Layer<Rpc.ToHandler<Rpcs>, E, R>
}) {
	return Layer.provide(
		RpcServer.layer(
			// Marked for every server before its handler or auth check runs, so a subscription is never read as a failed call.
			options.group.middleware(RpcStream),
			// One call that crashes ends itself, never the other reads of its connection.
			{disableFatalDefects: true, disableTracing: options.disableTracing}
		),
		layerRpcProtocol
	).pipe(Layer.provide(options.handlers), Layer.provide(layerRpcStream))
}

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
