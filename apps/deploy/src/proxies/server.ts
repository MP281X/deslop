import {
	Array,
	Context,
	Duration,
	Effect,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Option,
	Path,
	Record,
	Schedule,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {AppError, ToolPath, executeProcess} from '@deslop/runtime/server/process'
import {installService} from '@deslop/runtime/server/services'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {RUNTIME_PATH, RuntimeConfig} from '@deslop/runtime/shared/schema'
import {answered} from '@deslop/runtime/shared/spans'

import type {Exposure} from '#exposures/contract.ts'
import {CADDY_UNIT} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

// The Caddyfile binds Caddy's management listener here, on loopback.
export const CADDY_ADMIN_PORT = 20_219
const CADDY_ADMIN = `http://127.0.0.1:${CADDY_ADMIN_PORT}`

// A site as Caddy says it holds it: its hostname and, inside its steps, the address it passes requests to.
export class CaddyRoute extends Schema.Class<CaddyRoute, {readonly brand: unique symbol}>('deploy/CaddyRoute')({
	handle: Schema.Array(
		Schema.Struct({
			routes: Schema.Array(
				Schema.Struct({
					handle: Schema.Array(
						Schema.Struct({upstreams: Schema.OptionFromOptionalKey(Schema.Array(Schema.Struct({dial: Schema.String})))})
					)
				})
			)
		})
	),
	match: Schema.Array(Schema.Struct({host: Schema.Array(Schema.String)}))
}) {}

// Without a site Caddy names no app.
export class CaddyConfig extends Schema.Class<CaddyConfig, {readonly brand: unique symbol}>('deploy/CaddyConfig')({
	apps: Schema.OptionFromOptionalKey(
		Schema.Struct({
			http: Schema.Struct({servers: Schema.Record(Schema.String, Schema.Struct({routes: Schema.Array(CaddyRoute)}))})
		})
	)
}) {}

// One site as the Caddyfile holds it.
function siteOf(row: Exposure) {
	return `${row.hostname} {\n\tencode\n\treverse_proxy 127.0.0.1:${row.port}\n}\n`
}

// The Deslop runtime a port's server reports, if it answers as one. A local server need not speak Deslop, but a redirect cannot attest to the local origin.
const readRuntime = Effect.fnUntraced(function* (port: number) {
	yield* Effect.annotateCurrentSpan({port})
	return yield* fetchDecoded(
		HttpClientRequest.get(`http://127.0.0.1:${port}${RUNTIME_PATH}`),
		Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
			if (response.status < 200 || (response.status >= 300 && response.status < 400) || response.status >= 500) {
				return yield* DeployError.make({message: 'The local runtime probe did not get a definitive answer'})
			}
			if (response.status >= 400 || !String.includes(response.headers['content-type'] ?? '', 'json')) {
				return Option.none<RuntimeConfig>()
			}
			return Option.some(yield* HttpClientResponse.schemaBodyJson(RuntimeConfig)(response))
		}),
		Duration.seconds(2)
	).pipe(
		Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
		Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
		Effect.tap(
			Option.match({onNone: () => Effect.void, onSome: found => Effect.annotateCurrentSpan({app: found.name})})
		),
		// An app that starts answers 503 and a busy one nothing in time: no failure of Deploy's, whose pass says when it lasts.
		Effect.mapError(cause =>
			answered(
				DeployError.make({cause: Option.some(cause), message: 'Could not verify what answers on the local port'})
			)
		)
	)
})

// Those of `rows` that Caddy holds at their address and port.
const readServed = Effect.fnUntraced(function* (rows: readonly Exposure[]) {
	const addresses = pipe(
		yield* fetchDecoded(
			// Caddy answers a fetch only when it names Caddy's own address as its origin.
			HttpClientRequest.get(`${CADDY_ADMIN}/config/`, {headers: {origin: CADDY_ADMIN}}),
			okJson(CaddyConfig),
			Duration.seconds(2)
		),
		config => Option.toArray(config.apps),
		Array.flatMap(apps => Record.values(apps.http.servers)),
		Array.flatMap(Struct.get('routes')),
		Array.flatMap(route =>
			pipe(
				route.match,
				Array.flatMap(Struct.get('host')),
				Array.cartesianWith(
					pipe(
						route.handle,
						Array.flatMap(Struct.get('routes')),
						Array.flatMap(Struct.get('handle')),
						Array.flatMap(step => Array.flatten(Option.toArray(step.upstreams)))
					),
					(host, upstream) => `${host} ${upstream.dial}`
				)
			)
		),
		HashSet.fromIterable
	)
	return Array.filter(rows, row => HashSet.has(addresses, `${row.hostname} 127.0.0.1:${row.port}`))
})

// This worker's HTTPS front, Caddy, and what a port's server says it is.
export class Proxies extends Context.Service<
	Proxies,
	{
		// Caddy serves exactly these rows.
		readonly apply: (rows: readonly Exposure[]) => Effect.Effect<void, DeployError>
		// The Deslop runtime a port's server reports, if it answers as one.
		readonly runtime: (port: number) => Effect.Effect<Option.Option<RuntimeConfig>, DeployError>
		// Those of these rows that Caddy serves now and its file, Deploy's last decision, still holds. After a failed load the two differ: a site only in the file was never served, and one only in Caddy was withdrawn.
		readonly served: (rows: readonly Exposure[]) => Effect.Effect<readonly Exposure[], DeployError>
		// Caddy accepts these rows; nothing changes.
		readonly validate: (rows: readonly Exposure[]) => Effect.Effect<void, DeployError>
	}
>()('@deslop/deploy/proxies/server/Proxies') {
	// The Caddyfile and Caddy's certificates live in `directory`.
	static readonly layer = (directory: string) =>
		Layer.effect(
			this,
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem
				const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
				const path = yield* Path.Path
				const http = yield* Effect.context<HttpClient.HttpClient>()
				yield* fs.makeDirectory(directory, {mode: 0o700, recursive: true})
				// A Deploy killed during a reload leaves its staging entry behind; the startup Caddyfile has no dot after its name.
				yield* Effect.flatMap(
					fs.readDirectory(directory),
					Effect.forEach(
						name =>
							String.startsWith(name, 'Caddyfile.')
								? fs.remove(path.join(directory, name), {force: true, recursive: true})
								: Effect.void,
						{discard: true}
					)
				)
				// Unpacked on the first public exposure, not on every start.
				const caddy = (yield* ToolPath)('caddy').pipe(
					Effect.provideService(FileSystem.FileSystem, fs),
					Effect.provideService(Path.Path, path)
				)
				const configFile = path.join(directory, 'Caddyfile')
				function run(program: string, args: string[]) {
					return executeProcess(program, args).pipe(
						Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
						Effect.timeout(Duration.seconds(30))
					)
				}
				// Each call stages in a file of its own, so a validation never overwrites the rows another call is about to load.
				const written = Effect.fnUntraced(function* (rows: readonly Exposure[]) {
					const binary = yield* caddy
					yield* fs.makeDirectory(path.join(directory, 'caddy'), {mode: 0o700, recursive: true})
					const staged = yield* fs.makeTempFileScoped({directory, prefix: 'Caddyfile.'})
					yield* fs.chmod(staged, 0o600)
					// A stop waits at most ten seconds for open connections such as WebSockets, never forever.
					yield* fs.writeFileString(
						staged,
						`{\n\tadmin 127.0.0.1:${CADDY_ADMIN_PORT}\n\tgrace_period 10s\n\tpersist_config off\n\tstorage file_system {\n\t\troot ${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.String))(path.join(directory, 'caddy'))}\n\t}\n}\n\n${pipe(
							rows,
							Array.map(siteOf),
							Array.join('\n')
						)}`
					)
					yield* run(binary, ['validate', '--config', staged, '--adapter', 'caddyfile'])
					return {binary, staged}
				})
				return Proxies.of({
					apply: Effect.fn('Proxies.apply')(
						function* (rows) {
							const config = yield* written(rows)
							yield* fs.rename(config.staged, configFile)
							// A reload keeps Caddy's process, and every release of Deploy unpacks Caddy again. Only a build known to differ restarts it: `cmp` exits 1 for that and 2 when it could not compare, as with no process, which the start below covers.
							const pid = yield* run('systemctl', ['--user', 'show', '--property=MainPID', '--value', CADDY_UNIT])
							const outdated = yield* Effect.match(
								run('cmp', ['--silent', `/proc/${String.trim(pid)}/exe`, config.binary]),
								{
									onFailure: cause => Schema.is(AppError)(cause) && Option.contains(cause.exitCode, 1),
									onSuccess: Function.constFalse
								}
							)
							yield* installService(
								'deploy-caddy',
								[config.binary, 'run', '--config', configFile, '--adapter', 'caddyfile'],
								outdated ? {} : {restart: false}
							).pipe(
								Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
								Effect.provideService(FileSystem.FileSystem, fs),
								Effect.provideService(Path.Path, path)
							)
							yield* Effect.retry(
								run(config.binary, [
									'reload',
									'--address',
									`127.0.0.1:${CADDY_ADMIN_PORT}`,
									'--config',
									configFile,
									'--adapter',
									'caddyfile'
								]),
								{schedule: Schedule.spaced(Duration.millis(200)), times: 10, while: Schema.is(AppError)}
							)
						},
						Effect.scoped,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Caddy did not load the owned public exposures'})
						)
					),
					runtime: Effect.fn('Proxies.runtime')(port => Effect.provideContext(readRuntime(port), http)),
					served: Effect.fn('Proxies.served')(
						function* (rows) {
							const file = yield* fs.readFileString(configFile)
							return Array.filter(yield* readServed(rows), row => String.includes(file, `\n${siteOf(row)}`))
						},
						Effect.provideContext(http),
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Caddy did not say what it serves'})
						)
					),
					validate: Effect.fn('Proxies.validate')(
						function* (rows) {
							yield* written(rows)
						},
						Effect.scoped,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Caddy refused this public exposure'})
						)
					)
				})
			})
		)
}
