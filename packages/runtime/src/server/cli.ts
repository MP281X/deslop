import {execArgv, execPath} from 'node:process'

import {NodeCrypto, NodeHttpClient, NodeRuntime, NodeServices} from '@effect/platform-node'

import {
	Array,
	ByteSize,
	Config,
	ConfigProvider,
	Effect,
	Layer,
	Logger,
	Option,
	Path,
	Predicate,
	Record,
	Runtime,
	Schedule,
	Schema,
	Stdio,
	Stream,
	String,
	pipe
} from 'effect'

import {Command, Flag} from 'effect/cli'
import {HttpRouter} from 'effect/http'

import {Auth} from '#server/auth.ts'
import {layerHeldOpen} from '#server/held-open.ts'
import {
	serverMiddleware,
	layerIcon,
	layerNodeHttpServer,
	layerServerProtocol,
	layerRoutes,
	layerTelemetry,
	layerWeb
} from '#server/http.ts'
import {Origins, originsOn} from '#server/origins.ts'
import {appName, packageMetadata, packageRoot} from '#server/package.ts'
import {AppError, executeProcess} from '#server/process.ts'
import {starting} from '#server/rounds.ts'
import type {AppRouter} from '#server/router.ts'
import {layerAppRouter} from '#server/router.ts'
import {Installed, isInstalled, refuseLive, scratchPort} from '#server/scratch.ts'
import {
	installService,
	installUpdateService,
	refreshService,
	serviceStatus,
	uninstallService
} from '#server/services.ts'
import {checkoutRoot, dataDirectory, dataPath, layerDataStore, layerMemoryStore} from '#server/store.ts'
import {Strangers} from '#server/strangers.ts'
import {confirmRelease, installRelease, updateRelease, updaterNpm, withLifecycleLock} from '#server/update.ts'
import type {RpcMember, RpcPublic} from '#shared/auth.ts'
import {Port} from '#shared/schema.ts'

export type Setting = {
	readonly description: string
	readonly flag: string
	readonly schema: Schema.Codec<string, string>
}

const SETTINGS = {
	APNS_KEY_ID: {description: "The APNs signing key's id", flag: 'apns-key-id', schema: Schema.NonEmptyString},
	APNS_TEAM_ID: {
		description: 'The Apple team that owns the APNs key',
		flag: 'apns-team-id',
		schema: Schema.NonEmptyString
	},
	DOMAIN: {
		description: 'Parent domain for Deslop apps, read only from this flag; without it every caller is the developer',
		flag: 'domain',
		schema: Schema.String.check(Schema.isPattern(/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z](?:[a-z\d-]*[a-z\d])?$/iu))
	}
} satisfies Record<string, Setting>

// A stopped Tailscale still tells its last name, so only a running one names this machine.
const TailnetName = Schema.fromJsonString(
	Schema.Struct({
		BackendState: Schema.Literal('Running'),
		Self: Schema.Struct({
			DNSName: Schema.String.check(
				Schema.isPattern(/^[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+\.?$/iu)
			)
		})
	})
)

// Without a domain, Tailscale Serve publishes the app on this machine's tailnet name at the same port, as worker Deploys and previews do.
const tailnetOrigins = Effect.fnUntraced(function* (port: string) {
	const status = yield* Schema.decodeEffect(TailnetName)(
		yield* executeProcess('tailscale', ['status', '--json'], {timeout: '5 seconds'})
	)
	const app = yield* Effect.fromOption(
		Option.liftThrowable(() => new URL(`https://${String.replace(status.Self.DNSName, /\.$/u, '')}:${port}`))()
	)
	return Origins.of({app, domain: Option.none()})
})

// Serves on this machine's tailnet name. While Tailscale cannot name it, the app listens on loopback alone, so nobody but this machine reaches it; once named, it starts over under that name, because its layers read their address once.
export const serveOnTailnet = Effect.fn('Cli.serveOnTailnet')(function* <E, R>(
	port: string,
	serve: (origins: Origins['Service']) => Effect.Effect<never, E, R>
) {
	const named = yield* Effect.option(tailnetOrigins(port))
	if (Option.isSome(named)) return yield* serve(named.value)
	yield* Effect.logWarning('Tailscale did not name this machine: serving on this machine only until it does')
	const later = yield* Effect.raceFirst(
		serve(Origins.of({app: new URL(`http://127.0.0.1:${port}`), domain: Option.none()})),
		Effect.option(tailnetOrigins(port)).pipe(
			Effect.repeat({schedule: Schedule.spaced('10 seconds'), until: Option.isSome}),
			Effect.flatMap(Effect.fromOption)
		)
	)
	yield* Effect.logInfo(`Tailscale is back: serving as ${later.app.host}`)
	return yield* serve(later)
})

const layerPlatform = Layer.mergeAll(NodeServices.layer, NodeHttpClient.layerFetch, NodeCrypto.layer)

// An app reaches the router only through `layerHttp`, `layerRpc` and `layerMcp`, so every surface it serves names who may call it.
export type Provided =
	| Layer.Success<typeof layerPlatform>
	| AppRouter
	| Auth
	| Origins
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
		Auth | RpcMember | RpcPublic,
		E,
		Layer.Success<typeof layerPlatform> | Layer.Success<ReturnType<typeof layerDataStore>> | Origins
	>
	readonly icon: string
	// The largest RPC message the socket accepts, 1 MiB unless an app's payloads need more.
	readonly maxFrameSize?: ByteSize.ByteSize
	// Scope receives every app's telemetry, so of its own it sends only what was slow or failed.
	readonly receiver?: true
	// What the app serves beside its icon and its web page.
	readonly routes?: Routes<A, E>
	readonly settings?: Record<string, Setting>
	// An app that keeps no data gets its database services from memory, with no file.
	readonly store?: false
	// Strangers open this app: Scope still gets its routes, speed, results and errors, and nothing that says who asked.
	readonly strangers?: true
}

function server<A, E>(app: AppOptions<A, E>) {
	const frames = app.maxFrameSize ?? ByteSize.mebibytes(1)
	// Keep `HttpMiddleware.SpanNameGenerator` in the built context so `HttpRouter.serve`'s outer tracer names requests with it.
	const routes = Layer.provideMerge(
		Layer.mergeAll(app.routes ?? Layer.empty, layerRoutes, layerIcon(app.icon), layerWeb),
		layerAppRouter
	)
	const auth: NonNullable<AppOptions<A, E | Config.ConfigError>['auth']> = app.auth ?? Auth.layer
	const base = Layer.mergeAll(layerServerProtocol, layerTelemetry({receiver: app.receiver === true})).pipe(
		Layer.provideMerge(layerNodeHttpServer(frames)),
		Layer.provideMerge(Layer.succeed(Strangers, app.strangers === true)),
		Layer.provideMerge(layerPlatform)
	)
	// Outside the router: member routes ask Gateway on each request, and the layers that serve them ask it once.
	return layerHeldOpen(HttpRouter.serve(routes, {disableLogger: true, middleware: serverMiddleware})).pipe(
		Layer.provide(auth),
		Layer.provide(app.store === false ? layerMemoryStore : Layer.unwrap(Effect.map(dataDirectory, layerDataStore))),
		Layer.build,
		starting,
		Layer.effectContext,
		Layer.provide(base)
	)
}

function output(text: string) {
	return Effect.flatMap(Stdio.Stdio, stdio => Stream.run(Stream.make(text), stdio.stdout()))
}

export function runApp<A, E>(app: AppOptions<A, E>) {
	function serve(origins: Origins['Service']) {
		return Layer.launch(Layer.provide(server(app), Layer.succeed(Origins, origins)))
	}
	const program = Effect.gen(function* () {
		const metadata = yield* packageMetadata
		const name = yield* appName
		const settings: Record<string, Setting> = {
			...SETTINGS,
			PORT: {
				description: `Listen port; defaults to ${metadata.config.port} installed and ${scratchPort(metadata.config.port)} otherwise`,
				flag: 'port',
				schema: Port
			},
			...app.settings
		}
		const root = Command.withSharedFlags(
			Command.make(name),
			Record.map(settings, (setting, key) => {
				const flag = pipe(Flag.String(setting.flag), Flag.withSchema(setting.schema))
				// The domain sends telemetry to the live Scope and signs callers in at the live Gateway, so only an explicit `--domain` sets it: whatever a shell exports, a checkout or scratch server stays local. Installed units carry the flag.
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
					const asked = yield* Schema.decodeEffect(Schema.OptionFromUndefinedOr(Schema.FiniteFromString))(flags['PORT'])
					const installed = yield* isInstalled(name, asked)
					const number = Option.getOrElse(asked, () =>
						installed ? metadata.config.port : scratchPort(metadata.config.port)
					)
					if (!installed) yield* refuseLive(number, yield* dataPath)
					const port = `${number}`
					return yield* Effect.gen(function* () {
						if (Predicate.isUndefined(flags['DOMAIN'])) return yield* serveOnTailnet(port, serve)
						return yield* serve(originsOn(flags['DOMAIN'], yield* appName))
					}).pipe(
						Effect.provideService(Installed, installed),
						Effect.provideService(
							ConfigProvider.ConfigProvider,
							// The flags first, then the environment, for each app's own settings.
							ConfigProvider.orElse(ConfigProvider.fromUnknown({...flags, PORT: port}), ConfigProvider.fromEnv())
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
							const path = yield* Path.Path
							const flags = yield* given
							// Its data would be the checkout's, and the installed app speaks to phones and controls the machine.
							if (Option.isSome(yield* checkoutRoot)) {
								return yield* AppError.make({
									message: `A checkout cannot be the installed ${name}; install @deslop/${name} from npm`
								})
							}
							// The timer this installs can only ever succeed with an npm beside this Node and an address to check.
							yield* updaterNpm
							const entry = path.join(yield* installRelease(name, metadata.version, packageRoot), 'dist', 'server.js')
							const args = Array.flatten(
								Record.collect(flags, (key, value) => [`--${settings[key]?.flag ?? key}`, value])
							)
							yield* output(yield* installService(name, [execPath, ...execArgv, entry, ...args]))
							yield* installUpdateService(name, [execPath, ...execArgv, entry, ...args, 'service', 'update'])
							yield* confirmRelease(name, flags['PORT'] ?? `${metadata.config.port}`, metadata.version)
						}, withLifecycleLock(name))
					),
					Command.make('status', {}, () => Effect.flatMap(serviceStatus(name), output)),
					Command.make('uninstall', {}, () => Effect.flatMap(withLifecycleLock(name)(uninstallService(name)), output)),
					Command.make(
						'update',
						{},
						Effect.fnUntraced(function* () {
							const flags = yield* given
							return yield* updateRelease(name, flags['PORT'] ?? `${metadata.config.port}`).pipe(
								Effect.tap(refreshService(name)),
								withLifecycleLock(name),
								Effect.flatMap(output)
							)
						})
					)
				])
			]),
			Command.run({version: metadata.version})
		)
	})
	NodeRuntime.runMain(
		program.pipe(Effect.scoped, Effect.provideService(Logger.LogToStderr, true), Effect.provide(layerPlatform)),
		// Told to stop, as at every update, is not a failure to systemd.
		{teardown: (exit, onExit) => Runtime.defaultTeardown(exit, code => onExit(code === 130 ? 0 : code))}
	)
}
