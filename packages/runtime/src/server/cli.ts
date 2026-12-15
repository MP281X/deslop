import {execArgv, execPath} from 'node:process'

import {NodeCrypto, NodeHttpClient, NodeRuntime, NodeServices} from '@effect/platform-node'

import {
	Array,
	ByteSize,
	Config,
	ConfigProvider,
	Effect,
	FileSystem,
	Layer,
	Logger,
	Option,
	Path,
	Record,
	Schema,
	Stdio,
	Stream,
	String,
	pipe
} from 'effect'
import type {Types} from 'effect'

import {Command, Flag} from 'effect/cli'
import type {HttpServerRequest, HttpServerResponse} from 'effect/http'
import {HttpRouter} from 'effect/http'

import {Auth} from '#server/auth.ts'
import {
	serverMiddleware,
	layerIcon,
	layerNodeHttpServer,
	layerServerProtocol,
	layerRoutes,
	layerTelemetry,
	layerWeb
} from '#server/http.ts'
import {Origins} from '#server/origins.ts'
import {appName, packageMetadata, packageRoot} from '#server/package.ts'
import {executeProcess} from '#server/process.ts'
import type {AppRouter} from '#server/router.ts'
import {layerAppRouter} from '#server/router.ts'
import {installService, installUpdateService, serviceStatus, uninstallService} from '#server/services.ts'
import {dataDirectory, layerDataStore, layerMemoryStore} from '#server/store.ts'
import {confirmRelease, linkRelease, runtimeUrl, updateRelease, updaterNpm, withLifecycleLock} from '#server/update.ts'
import type {RpcAdmin, RpcMember, RpcPublic} from '#shared/auth.ts'
import {Port} from '#shared/schema.ts'

const DEFAULT_HOST = '127.0.0.1'

export type Setting = {
	readonly description: string
	readonly flag: string
	readonly schema: Schema.Codec<string, string>
}

const SETTINGS = {
	DOMAIN: {
		description: 'Parent domain for Deslop apps, read only from this flag; without it every caller is the developer',
		flag: 'domain',
		schema: Schema.String.check(Schema.isPattern(/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z](?:[a-z\d-]*[a-z\d])?$/iu))
	},
	HOST: {description: `Listen address; defaults to ${DEFAULT_HOST}`, flag: 'host', schema: Schema.NonEmptyString}
} satisfies Record<string, Setting>

// Without a domain, Tailscale Serve publishes the app on this machine's tailnet name at the same port, as worker Deploys and previews do.
const deriveOrigins = Effect.fnUntraced(function* (given: Record<string, string>, port: string) {
	const domain = Option.fromUndefinedOr(given['DOMAIN'])
	if (Option.isNone(domain)) {
		const status = yield* Schema.decodeEffect(
			Schema.fromJsonString(Schema.Struct({Self: Schema.Struct({DNSName: Schema.NonEmptyString})}))
		)(yield* executeProcess('tailscale', ['status', '--json'], {timeout: '5 seconds'}))
		return Origins.of({
			app: new URL(`https://${String.replace(status.Self.DNSName, /\.$/u, '')}:${port}`),
			domain: Option.none()
		})
	}
	return Origins.of({
		app: new URL(`https://${yield* appName}.${domain.value}`),
		domain: Option.some({
			auth: new URL(`https://auth.${domain.value}`),
			gateway: new URL(`https://gateway.${domain.value}`),
			traces: new URL(`https://scope.${domain.value}`)
		})
	})
})

const layerPlatform = Layer.mergeAll(NodeServices.layer, NodeHttpClient.layerFetch, NodeCrypto.layer)

// An app reaches the router only through `layerHttp`, `layerRpc` and `layerMcp`, so every surface it serves names who may call it.
export type Provided =
	| Layer.Success<typeof layerPlatform>
	| AppRouter
	| Auth
	| Origins
	| RpcAdmin
	| RpcMember
	| RpcPublic
	| Layer.Success<ReturnType<typeof layerDataStore>>
	| Layer.Success<typeof layerServerProtocol>

export type Routes<A, E> = Layer.Layer<
	A,
	E,
	| Provided
	| HttpRouter.Request<RequestErrorKind, unknown>
	| HttpRouter.Request<RequestRequiresKind, Provided | HttpRouter.GlobalProvided>
>

// The kinds HttpRouter.Request marks route requirements with.
export type RequestErrorKind = typeof RequestErrorKind.Type
export const RequestErrorKind = Schema.Literals(['Error', 'GlobalError'])
export type RequestRequiresKind = typeof RequestRequiresKind.Type
export const RequestRequiresKind = Schema.Literals(['Requires', 'GlobalRequires'])

export type AppOptions<A, E> = {
	readonly auth?: Layer.Layer<
		Auth | RpcAdmin | RpcMember | RpcPublic,
		E,
		Layer.Success<typeof layerPlatform> | Layer.Success<ReturnType<typeof layerDataStore>> | Origins
	>
	readonly icon: string
	// The largest RPC message the socket accepts, 1 MiB unless an app's payloads need more.
	readonly maxFrameSize?: ByteSize.ByteSize
	// Wraps every answer, the runtime's own and unmatched paths included; it can read the caller but serves nothing itself.
	readonly middleware?: Effect.Effect<
		(
			app: Effect.Effect<HttpServerResponse.HttpServerResponse, Types.unhandled>
		) => Effect.Effect<HttpServerResponse.HttpServerResponse, Types.unhandled, HttpServerRequest.HttpServerRequest>,
		never,
		Auth
	>
	readonly routes: Routes<A, E>
	readonly settings?: Record<string, Setting>
	// An app that keeps no data gets its database services from memory, with no file.
	readonly store?: false
	// Scope receives telemetry, so it never exports its own.
	readonly telemetry?: false
}

function server<A, E>(app: AppOptions<A, E>) {
	const frames = app.maxFrameSize ?? ByteSize.mebibytes(1)
	// Keep `HttpMiddleware.SpanNameGenerator` in the built context so `HttpRouter.serve`'s outer tracer names every HTTP span by its route template.
	const routes = Layer.provideMerge(
		Layer.mergeAll(
			app.routes,
			layerRoutes,
			layerIcon(app.icon),
			layerWeb,
			Option.match(Option.fromUndefinedOr(app.middleware), {
				onNone: () => Layer.empty,
				onSome: middleware => HttpRouter.middleware(middleware, {global: true})
			})
		),
		layerAppRouter
	)
	const auth: NonNullable<AppOptions<A, E | Config.ConfigError>['auth']> = app.auth ?? Auth.layer
	// Outside the router: member routes ask Auth on each request, and the layers that serve them ask it once.
	return HttpRouter.serve(routes, {disableLogger: true, middleware: serverMiddleware}).pipe(
		Layer.provide(auth),
		Layer.provide(app.store === false ? layerMemoryStore : Layer.unwrap(Effect.map(dataDirectory, layerDataStore))),
		Layer.provide(Layer.mergeAll(layerServerProtocol, app.telemetry === false ? Layer.empty : layerTelemetry)),
		Layer.provideMerge(layerNodeHttpServer(frames)),
		Layer.provide(layerPlatform)
	)
}

function output(text: string) {
	return Effect.flatMap(Stdio.Stdio, stdio => Stream.run(Stream.make(text), stdio.stdout()))
}

export function runApp<A, E>(app: AppOptions<A, E>) {
	const program = Effect.gen(function* () {
		const metadata = yield* packageMetadata
		const name = yield* appName
		const settings: Record<string, Setting> = {
			...SETTINGS,
			PORT: {description: `Listen port; defaults to ${metadata.config.port}`, flag: 'port', schema: Port},
			...app.settings
		}
		const root = Command.withSharedFlags(
			Command.make(name),
			Record.map(settings, (setting, key) => {
				const flag = pipe(Flag.String(setting.flag), Flag.withSchema(setting.schema))
				// The domain sends telemetry to the live Scope and signs callers in at the live Auth, so only an explicit `--domain` sets it: whatever a shell exports, a checkout or scratch server stays local. Installed units carry the flag.
				if (key === 'DOMAIN') return pipe(flag, Flag.withDescription(setting.description), Flag.optional)
				return pipe(
					flag,
					Flag.withFallbackConfig(Config.schema(setting.schema, key)),
					Flag.withDescription(`${setting.description} [${key}]`),
					Flag.optional
				)
			})
		)
		const given = Effect.map(root, input => Record.getSomes(input))
		return yield* pipe(
			root,
			Command.withHandler(
				Effect.fnUntraced(function* (input) {
					const flags = Record.getSomes(input)
					const port = flags['PORT'] ?? `${metadata.config.port}`
					return yield* server(app).pipe(
						Layer.provide(Layer.succeed(Origins, yield* deriveOrigins(flags, port))),
						Layer.launch,
						Effect.provideService(
							ConfigProvider.ConfigProvider,
							// The flags first, then the environment, for the settings that are settings: the listen address and each app's own.
							ConfigProvider.orElse(
								ConfigProvider.fromUnknown({HOST: DEFAULT_HOST, ...flags, PORT: port}),
								ConfigProvider.fromEnv()
							)
						)
					)
				})
			),
			Command.withSubcommands([
				Command.withSubcommands(Command.make('service'), [
					Command.make(
						'install',
						{},
						Effect.fnUntraced(function* () {
							const fs = yield* FileSystem.FileSystem
							const path = yield* Path.Path
							const flags = yield* given
							// Without a domain the service needs Tailscale to name its address: fail here, not at its first start.
							yield* deriveOrigins(flags, flags['PORT'] ?? `${metadata.config.port}`)
							// The timer this installs can only ever succeed with an npm beside this Node and an address to check.
							yield* updaterNpm
							const url = yield* runtimeUrl(flags['HOST'] ?? DEFAULT_HOST, flags['PORT'] ?? `${metadata.config.port}`)
							// The unit runs whatever `current` links to: this package now, the updater's releases later.
							const entry = path.join(
								yield* linkRelease(name, 'current', yield* fs.realPath(packageRoot)),
								'dist',
								'server.js'
							)
							const args = Array.flatten(
								Record.collect(flags, (key, value) => [`--${settings[key]?.flag ?? key}`, value])
							)
							yield* output(yield* installService(name, [execPath, ...execArgv, entry, ...args]))
							yield* installUpdateService(name, [execPath, ...execArgv, entry, ...args, 'service', 'update'])
							// The first release that answers is the one the first update falls back to.
							yield* confirmRelease(name, url)
						}, withLifecycleLock(name))
					),
					Command.make('status', {}, () => Effect.flatMap(serviceStatus(name), output)),
					Command.make('uninstall', {}, () => Effect.flatMap(withLifecycleLock(name)(uninstallService(name)), output)),
					Command.make(
						'update',
						{},
						Effect.fnUntraced(function* () {
							const flags = yield* given
							const url = yield* runtimeUrl(flags['HOST'] ?? DEFAULT_HOST, flags['PORT'] ?? `${metadata.config.port}`)
							return yield* Effect.flatMap(withLifecycleLock(name)(updateRelease(name, url)), output)
						})
					)
				])
			]),
			Command.run({version: metadata.version})
		)
	})
	NodeRuntime.runMain(
		program.pipe(Effect.scoped, Effect.provideService(Logger.LogToStderr, true), Effect.provide(layerPlatform))
	)
}
