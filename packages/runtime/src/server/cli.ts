import {NodeCrypto, NodeHttpClient, NodeRuntime, NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'

import {
	Array,
	ByteSize,
	Config,
	ConfigProvider,
	Context,
	Effect,
	Fiber,
	Function,
	Layer,
	Logger,
	Option,
	Predicate,
	Record,
	Runtime,
	Schedule,
	Schema,
	Scope,
	Stdio,
	Stream,
	String,
	pipe
} from 'effect'

import {Command, Flag} from 'effect/cli'
import {HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {Auth} from '#server/auth.ts'
import {Callers} from '#server/callers.ts'
import {openCopies} from '#server/copies.ts'
import {layerDiscreet} from '#server/discreet.ts'
import {layerHeldOpen} from '#server/held-open.ts'
import {serverMiddleware, layerNodeHttpServer, layerServerProtocol, layerRoutes, layerTelemetry} from '#server/http.ts'
import {Origins, originsOn} from '#server/origins.ts'
import {Owner, Phones} from '#server/owner.ts'
import {appName, packageMetadata, packageRoot} from '#server/package.ts'
import {AppError, executeProcess} from '#server/process.ts'
import {starting} from '#server/rounds.ts'
import type {AppRouter} from '#server/router.ts'
import {layerAppRouter} from '#server/router.ts'
import {Installed, isInstalled, refuseLive, scratchPort} from '#server/scratch.ts'
import {serviceStatus, uninstallService} from '#server/services.ts'
import {layerIcon, layerWeb} from '#server/site.ts'
import {checkoutRoot, dataDirectory, dataPath, layerDataStore, layerMemoryStore} from '#server/store.ts'
import {OpenTo} from '#server/strangers.ts'
import {installRelease, updates, withLifecycleLock} from '#server/update.ts'
import type {Access, RpcAdmin, RpcGuest, RpcUser} from '#shared/auth.ts'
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
	| Owner
	| Phones
	| RpcAdmin
	| RpcGuest
	| RpcUser
	| Layer.Success<ReturnType<typeof layerDataStore>>
	| Layer.Success<typeof layerServerProtocol>

// What an app's callers and shared parts are built on.
export type Ground = Layer.Success<typeof layerPlatform> | Origins | Layer.Success<ReturnType<typeof layerDataStore>>

export type Routes<A, E, S = never> = Layer.Layer<
	A,
	E,
	| Provided
	| S
	| HttpRouter.Request<RequestErrorKind, unknown>
	| HttpRouter.Request<RequestRequiresKind, Provided | S | HttpRouter.GlobalProvided>
>

// The kinds HttpRouter.Request marks route requirements with.
export type RequestErrorKind = typeof RequestErrorKind.Type
export const RequestErrorKind = Schema.Literals(['Error', 'GlobalError'])
export type RequestRequiresKind = typeof RequestRequiresKind.Type
export const RequestRequiresKind = Schema.Literals(['Requires', 'GlobalRequires'])

export type AppOptions<A, E, S = never, E2 = never> = {
	// Whom the app opens to at most: everyone, those the owner let into it, or its admins alone. Each of its calls says for itself who may make it. One that opens to users gives each of them a copy of the whole app, and Scope hears of either kind's callers nothing that says who asked.
	readonly access: Access
	// Who names the callers: Gateway for every app, and for Gateway itself.
	readonly callers?: Layer.Layer<Callers, E2, Ground>
	// Users share the owner's copy, whose tables say whose each row is. Only Gateway, which names them, is such an app.
	readonly everyone?: true
	readonly icon: string
	// The largest RPC message the socket accepts, 1 MiB unless an app's payloads need more.
	readonly maxFrameSize?: ByteSize.ByteSize
	// Extra built HTML pages served at clean paths alongside the home page (e.g. `'/cv'` -> `cv.html`).
	readonly pages?: readonly `/${string}`[]
	// Scope receives every app's telemetry, so of its own it sends only what was slow or failed.
	readonly receiver?: true
	// What the app serves beside its icon and its web page.
	readonly routes?: Routes<A, E, NoInfer<S>>
	readonly settings?: Record<string, Setting>
	// What all copies of the app use together, kept in the owner's: the same for everybody, and holding nothing of anyone.
	readonly shared?: Layer.Layer<S, E2, Ground>
	// An app that keeps no data gets its database services from memory, with no file.
	readonly store?: false
}

function server<A, E, S, E2>(app: AppOptions<A, E, S, E2>) {
	const frames = app.maxFrameSize ?? ByteSize.mebibytes(1)
	const routes = Layer.provideMerge(
		Layer.mergeAll(app.routes ?? Layer.empty, layerRoutes, layerIcon(app.icon), layerWeb(app.pages)),
		layerAppRouter
	)
	const callers: Layer.Layer<Callers, E2, Ground> = app.callers ?? Callers.layer
	const base = layerNodeHttpServer(frames).pipe(
		Layer.provideMerge(Layer.merge(layerServerProtocol, layerTelemetry({receiver: app.receiver === true}))),
		Layer.provideMerge(Layer.succeed(OpenTo, app.access)),
		Layer.provideMerge(layerPlatform)
	)
	// The whole app for one owner. Nothing in it is built once for several: a layer is only the same within one copy.
	function copyOf<E3, R3>(
		owner: Owner['Service'],
		store: Layer.Layer<Layer.Success<ReturnType<typeof layerDataStore>>, E3, R3>
	) {
		return Auth.layer.pipe(
			Layer.provideMerge(Layer.merge(store, Layer.succeed(Owner, owner))),
			Layer.provideMerge(Option.isSome(owner.person) ? layerDiscreet : Layer.empty),
			Layer.build,
			Effect.flatMap(context =>
				pipe(
					routes,
					HttpRouter.toHttpEffect,
					Effect.provideContext(context),
					Effect.map(Effect.provideContext(context))
				)
			),
			Effect.provideServiceEffect(Layer.CurrentMemoMap, Layer.makeMemoMap)
		)
	}
	const prepare = Effect.gen(function* () {
		const directory = yield* dataDirectory
		const everyone = app.access !== 'user' || app.everyone === true
		// Its database alone: with this fiber's scope a closed socket would never end its calls.
		const own = Context.pick(
			SqliteClient.SqliteClient,
			SqlClient.SqlClient,
			Reactivity.Reactivity
		)(yield* Effect.context<Layer.Success<ReturnType<typeof layerDataStore>>>())
		const first = yield* copyOf({directory, everyone, person: Option.none()}, Layer.succeedContext(own))
		// Without a domain nobody signs in, and every caller is the admin.
		const answer = yield* everyone || Option.isNone((yield* Origins).domain)
			? Effect.succeed(Function.constant(first))
			: openCopies({directory, first, open: owner => copyOf(owner, layerDataStore(owner.directory))})
		return {handle: Effect.flatMap(HttpServerRequest.HttpServerRequest, request => answer(request.headers))}
	})
	const services = (app.shared ?? Layer.empty).pipe(
		Layer.provideMerge(Layer.merge(callers, Phones.layer)),
		Layer.provideMerge(app.store === false ? layerMemoryStore : Layer.unwrap(Effect.map(dataDirectory, layerDataStore)))
	)
	// Once the port is open, a first visit waits for the real page instead of getting a plain 503 during startup.
	return Effect.gen(function* () {
		// Stop taking requests before releasing the resources they use.
		const scope = yield* Scope.fork(yield* Effect.scope)
		const ready = yield* Layer.build(services).pipe(
			Effect.flatMap(context =>
				prepare.pipe(
					Effect.provideContext(context),
					Effect.map(page => Effect.provideContext(page.handle, context))
				)
			),
			Scope.provide(scope),
			Effect.forkScoped
		)
		// Only a startup that actually failed gets the retryable status. The server itself still fails below.
		yield* ready.pipe(
			Fiber.join,
			Effect.interruptible,
			Effect.matchCauseEffect({
				onFailure: () =>
					Effect.succeed(
						HttpServerResponse.empty({headers: {'cache-control': 'no-store', 'retry-after': '1'}, status: 503})
					),
				onSuccess: Function.identity
			}),
			HttpServer.serveEffect(serverMiddleware)
		)
		yield* ready.pipe(Fiber.join, Effect.asVoid)
		yield* HttpServer.logAddress
	}).pipe(starting, Layer.effectDiscard, layerHeldOpen, Layer.provide(base))
}

function output(text: string) {
	return Effect.flatMap(Stdio.Stdio, stdio => Stream.run(Stream.make(text), stdio.stdout()))
}

export function runApp<A, E, S = never, E2 = never>(app: AppOptions<A, E, S, E2>) {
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
					const running = Effect.gen(function* () {
						if (Predicate.isUndefined(flags['DOMAIN'])) return yield* serveOnTailnet(port, serve)
						return yield* serve(originsOn(flags['DOMAIN'], name, metadata.config.hostname))
					})
					return yield* (installed ? Effect.raceFirst(running, updates(name, metadata.version)) : running).pipe(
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
							const flags = yield* given
							// Its data would be the checkout's, and the installed app speaks to phones and controls the machine.
							if (Option.isSome(yield* checkoutRoot)) {
								return yield* AppError.make({
									message: `A checkout cannot be the installed ${name}; install @deslop/${name} from npm`
								})
							}
							const args = Array.flatten(
								Record.collect(flags, (key, value) => [`--${settings[key]?.flag ?? key}`, value])
							)
							const port = flags['PORT'] ?? `${metadata.config.port}`
							yield* output(yield* installRelease(name, port, args, {packageRoot, version: metadata.version}))
						}, withLifecycleLock(name))
					),
					Command.make('status', {}, () => Effect.flatMap(serviceStatus(name), output)),
					Command.make('uninstall', {}, () => Effect.flatMap(withLifecycleLock(name)(uninstallService(name)), output))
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
