import {
	Array,
	Context,
	Duration,
	Effect,
	FileSystem,
	Function,
	Layer,
	Option,
	Path,
	Schedule,
	Schema,
	String,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {AppError, ToolPath, executeProcess} from '@deslop/runtime/server/process'
import {installService} from '@deslop/runtime/server/services'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {RUNTIME_PATH, RuntimeConfig} from '@deslop/runtime/shared/schema'
import {answered} from '@deslop/runtime/shared/spans'

import type {Exposure} from '#exposures/contract.ts'
import {CADDY_UNIT} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

// The Caddyfile binds Caddy's management listener here, on loopback.
export const CADDY_ADMIN_PORT = 20_219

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

// This worker's HTTPS front, Caddy, and what a port's server says it is.
export class Proxies extends Context.Service<
	Proxies,
	{
		// Caddy serves exactly these rows.
		readonly apply: (rows: readonly Exposure[]) => Effect.Effect<void, DeployError>
		// The Deslop runtime a port's server reports, if it answers as one.
		readonly runtime: (port: number) => Effect.Effect<Option.Option<RuntimeConfig>, DeployError>
		// Those of these rows that Caddy loaded and Deploy has not withdrawn since, as its file holds them.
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
				const served = Effect.fnUntraced(
					function* (rows: readonly Exposure[]) {
						if (!(yield* fs.exists(configFile))) return []
						const file = yield* fs.readFileString(configFile)
						return Array.filter(rows, row => String.includes(file, `\n${siteOf(row)}`))
					},
					Effect.mapError(cause =>
						DeployError.make({cause: Option.some(cause), message: 'Caddy’s file could not be read'})
					)
				)
				return Proxies.of({
					apply: Effect.fn('Proxies.apply')(
						function* (rows) {
							// Caddy starts from its file, so that loses a withdrawn site before the reload and gains a new one only after it: whatever fails between, the file never holds a site that Caddy did not load or that Deploy withdrew.
							const kept = yield* Effect.catch(served(rows), error =>
								Effect.as(Effect.logWarning('Caddy’s file is written anew', error), Array.empty<Exposure>())
							)
							yield* fs.rename((yield* written(kept)).staged, configFile)
							const config = yield* written(rows)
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
									config.staged,
									'--adapter',
									'caddyfile'
								]),
								{schedule: Schedule.spaced(Duration.millis(200)), times: 10, while: Schema.is(AppError)}
							)
							yield* fs.rename(config.staged, configFile)
						},
						Effect.scoped,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Caddy did not load the owned public exposures'})
						)
					),
					runtime: Effect.fn('Proxies.runtime')(port => Effect.provideContext(readRuntime(port), http)),
					served: Effect.fn('Proxies.served')(served),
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
